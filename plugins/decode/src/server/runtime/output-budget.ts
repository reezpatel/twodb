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

