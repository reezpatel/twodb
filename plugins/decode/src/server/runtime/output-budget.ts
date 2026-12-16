/**
 * Output-token budgeting for a model call.
 *
 * The old rule was `min(contextWindow, 32768)` — an arbitrary ceiling that
 * ignored what the provider says the model may emit and never reserved room for
 * the prompt. Reasoning models spend `max_tokens` on `reasoning_content` and
 * return empty content when they run out, so getting this wrong shows up as a
 * blank answer rather than an error.
 */

/** Ask for at least this much even in an almost-full window, so an answer is still possible. */
export const MIN_OUTPUT_TOKENS = 1_024;
/** Used when the catalogue knows nothing about the model (no window, no output cap). */
export const FALLBACK_OUTPUT_TOKENS = 8_192;

export interface OutputBudgetInput {
  /** Provider's per-request output cap (`limit_output`), if the catalogue has one. */
  outputCap: number | null;
  /** The model's total context window, if known. */
  contextWindow: number | null;
  /** Estimated size of the prompt about to be sent. */
  promptTokens: number;
}

/**
 * How many tokens to ask the model for.
 *
 * Authority order:
 *  1. never more than the provider's own output cap;
 *  2. never more than the window leaves after the prompt;
 *  3. never less than `MIN_OUTPUT_TOKENS`, so a nearly-full window still answers.
 *
 * Unknown window and unknown cap → `FALLBACK_OUTPUT_TOKENS`.
 */
export function outputBudget({ outputCap, contextWindow, promptTokens }: OutputBudgetInput): number {
  const cap = positive(outputCap);
  const window = positive(contextWindow);
  if (!cap && !window) return FALLBACK_OUTPUT_TOKENS;
  // Room the window leaves for the answer (undefined window = only the cap constrains us).
  const byPrompt = window ? Math.max(MIN_OUTPUT_TOKENS, window - Math.max(0, Math.ceil(promptTokens))) : Number.POSITIVE_INFINITY;
  const budget = cap ? Math.min(cap, byPrompt) : byPrompt;
  return Math.max(1, Math.round(Number.isFinite(budget) ? budget : FALLBACK_OUTPUT_TOKENS));
}

function positive(v: number | null | undefined): number | null {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}

/** ~4 characters per token, matching the estimate the agent loop already uses for context size. */
export function estimateTokens(chars: number): number {
  return Math.ceil(Math.max(0, chars) / 4);
}


/** Headroom for chat-template overhead (role markers, separators) the token estimate does not model. */
export const TEMPLATE_MARGIN_TOKENS = 512;

export interface TranscriptFitInput {
  /** The serialized conversation. */
  transcript: string;
  /** The summariser model's context window (null = unknown, so nothing is trimmed). */
  contextWindow: number | null;
  /** Tokens the system prompt occupies. */
  systemTokens: number;
  /** Tokens reserved for the answer. */
  outputTokens: number;
  marginTokens?: number;
}

export interface TranscriptFit {
  text: string;
  /** True when the oldest part was dropped to fit. */
  trimmed: boolean;
  /** The window is smaller than the fixed overhead, so nothing could be trimmed into it. */
  tightWindow?: boolean;
  /** Characters dropped from the front. */
  droppedChars: number;
  /** Estimated tokens of the fitted text. */
  tokens: number;
}

const omissionMarker = (dropped: number) => `[earlier conversation omitted: ${dropped.toLocaleString()} characters]\n`;

/**
 * Fit a transcript into a model's context window.
 *
 * The cap is the model's own window — not a fixed character count — so a large
 * model summarises more of the conversation and a small one summarises less.
 * Trimming drops the OLDEST text: the recent work is what a continuing agent
 * needs, and cutting the tail (as a plain `slice(0, N)` does) loses exactly that.
 *
 * Unknown window → returned unchanged: guessing a cap would silently lose data.
 */
export function fitTranscript({ transcript, contextWindow, systemTokens, outputTokens, marginTokens = TEMPLATE_MARGIN_TOKENS }: TranscriptFitInput): TranscriptFit {
  const window = positive(contextWindow);
  const unchanged: TranscriptFit = { text: transcript, trimmed: false, droppedChars: 0, tokens: estimateTokens(transcript.length) };
  if (!window) return unchanged;

  const availableTokens = window - Math.max(0, systemTokens) - Math.max(0, outputTokens) - Math.max(0, marginTokens);
  // The fixed overhead alone fills the window: trimming cannot help, and returning only a marker would throw the
  // conversation away for nothing. Pass it through and let the real call surface the truth about the window.
  if (availableTokens <= 0) return { ...unchanged, tightWindow: true };
  const availableChars = Math.floor(availableTokens * 4);
  if (transcript.length <= availableChars) return unchanged;

  // The marker itself costs budget, so reserve room for it before slicing.
  const reserve = omissionMarker(transcript.length).length;
  const keep = Math.max(1, availableChars - reserve);
  let tail = transcript.slice(transcript.length - keep);
  // Start on a line boundary so the first kept line is not a fragment.
  const firstBreak = tail.indexOf("\n");
  if (firstBreak >= 0) tail = tail.slice(firstBreak + 1);
  const droppedChars = transcript.length - tail.length;
  const text = `${omissionMarker(droppedChars)}${tail}`;
  return { text, trimmed: true, droppedChars, tokens: estimateTokens(text.length) };
}

/** A summary rarely needs more than this, and never more than an eighth of the window. */
export const SUMMARY_OUTPUT_FLOOR = 1_024;
export const SUMMARY_OUTPUT_SHARE = 8;

/**
 * Output budget to reserve for a summary, given the window it has to share with the transcript.
 * Keeps the summariser from claiming the whole window and squeezing out the conversation.
 */
export function summaryOutputBudget({ outputCap, contextWindow }: { outputCap: number | null; contextWindow: number | null }): number {
  const cap = positive(outputCap);
  const window = positive(contextWindow);
  if (!window) return cap ? Math.min(cap, FALLBACK_OUTPUT_TOKENS) : FALLBACK_OUTPUT_TOKENS;
  const share = Math.max(SUMMARY_OUTPUT_FLOOR, Math.floor(window / SUMMARY_OUTPUT_SHARE));
  // Never claim more than half the window: the conversation has to fit in the other half.
  const bounded = Math.min(share, Math.max(SUMMARY_OUTPUT_FLOOR, Math.floor(window / 2)));
  return cap ? Math.min(cap, bounded) : bounded;
}
