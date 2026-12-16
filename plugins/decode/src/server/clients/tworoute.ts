import type { Bridge } from "./host.js";
import { sleep } from "./host.js";

/**
 * TwoRoute client over `bridge.invoke` (delegation decode → two-router): model catalogue via `models.openai`, chat via the
 * server-side stream pair `completions.start` → `completions.poll` (bridge is unary), re-assembled into the same
 * `ChatChunk` async generator the agent loop consumed from SSE — including retry/backoff and abort.
 */

export interface ModelInfo {
  id: string;
  name: string;
  provider: string;
  connection: string;
  contextWindow: number | null;
  /** The provider's per-request output cap (null = unknown). */
  maxOutputTokens?: number | null;
  /** Supports extended thinking. */
  thinking?: boolean;
  /** Thinking levels the model supports (low|medium|high|max). */
  thinkingLevel?: string[];
  /** Input modalities from the catalog ("text", "image", "pdf"…). Empty = unknown. */
  inputModalities?: string[];
}

/** OpenAI-style content parts. `file` carries a base64 data URL (PDFs); TwoRoute maps it to the provider's native document block. */
export type ContentPart =
  | { type: "text"; text: string }
  | { type: "file"; file: { filename: string; file_data: string } }
  | { type: "image_url"; image_url: { url: string } }
  | { type: "document_text"; document_text: { name: string; text: string } }
  | { type: "input_audio"; input_audio: { data: string; format: string } }
  | { type: "video_url"; video_url: { url: string } };

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | ContentPart[] | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface ToolDef {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface ChatUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  cached_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number } | null;
}

interface ChatChoice {
  delta?: {
    content?: string | null;
    reasoning?: string | null;
    reasoning_content?: string | null;
    tool_calls?: Array<{ index: number; id?: string; function?: { name?: string; arguments?: string } }>;
  };
  finish_reason?: string | null;
}

/** Normalized chunk — delta/finish_reason lifted out of choices[0]. */
export interface ChatChunk {
  delta?: ChatChoice["delta"];
  finish_reason?: string | null;
  usage?: ChatUsage | null;
}

export const MAX_RETRIES = 20;
const BASE_DELAY_MS = 1000;
const MAX_DELAY_MS = 30_000;

export function backoffMs(attempt: number, retryAfterSeconds = 0, random = Math.random()) {
  if (retryAfterSeconds > 0) return Math.min(retryAfterSeconds * 1000, MAX_DELAY_MS);
  const exp = Math.min(BASE_DELAY_MS * 2 ** attempt, MAX_DELAY_MS);
  return exp / 2 + random * (exp / 2);
}

export const isTransientStatus = (status: number) => status === 408 || status === 425 || status === 429 || (status >= 500 && status !== 501);

/** Parses the SSE text TwoRoute buffers per chunk ("data: {…}\n\n") into normalized chunks; `[DONE]` → null marker. */
export function parseSseChunk(text: string): Array<ChatChunk | "done"> {
  const out: Array<ChatChunk | "done"> = [];
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (data === "[DONE]") {
      out.push("done");
      continue;
    }
    try {
      const raw = JSON.parse(data) as { choices?: ChatChoice[]; usage?: ChatUsage };
      const choice = raw.choices?.[0];
      const usage = raw.usage ? { ...raw.usage, cached_tokens: raw.usage.cached_tokens ?? raw.usage.prompt_tokens_details?.cached_tokens ?? 0 } : null;
      out.push({ delta: choice?.delta, finish_reason: choice?.finish_reason ?? null, usage });
    } catch {
      // keepalive / malformed — skip
    }
  }
  return out;
}

interface PollResult {
  chunks: Array<{ seq: number; data: string }>;
  nextAfter: number;
  done: boolean;
  error?: { status: number; message: string };
}

const MODEL_CACHE = new Map<string, { at: number; models: ModelInfo[] }>();

export function createTworouteClient(bridge: Bridge, cacheKey = "default") {
  const call = <T>(method: string, payload: unknown) => bridge("two-router", method, payload) as Promise<T>;

  async function listModels(): Promise<ModelInfo[]> {
    const hit = MODEL_CACHE.get(cacheKey);
    if (hit && Date.now() - hit.at < 60_000) return hit.models;
    const body = await call<{
      data?: Array<{
        id: string;
        owned_by?: string;
        context_window?: number;
        /** Per-request output cap from the model catalogue (TwoRouter's `limit_output`). */
        max_output_tokens?: number | null;
        thinking?: boolean;
        thinking_level?: string[];
        input_modalities?: string[];
      }>;
    }>("models.openai", {});
    const models = (body.data ?? []).map((m): ModelInfo => {
      const [conn, ...rest] = m.id.split("/");
      return {
        id: m.id,
        name: rest.join("/") || m.id,
        provider: m.owned_by ?? "",
        connection: conn!,
        contextWindow: m.context_window ?? null,
        maxOutputTokens: m.max_output_tokens ?? null,
        thinking: Boolean(m.thinking),
        thinkingLevel: m.thinking_level ?? [],
        inputModalities: m.input_modalities ?? [],
      };
    });
    MODEL_CACHE.set(cacheKey, { at: Date.now(), models });
    return models;
  }

  async function* streamChat(input: {
    model: string;
    messages: ChatMessage[];
    tools?: ToolDef[];
    maxTokens?: number;
    signal?: AbortSignal;
    effort?: string | null;
    onRetry?: (info: { attempt: number; maxRetries: number; delayMs: number; message: string }) => void;
    /** Test hook. */
    sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
  }): AsyncGenerator<ChatChunk> {
    const body: Record<string, unknown> = { model: input.model, messages: input.messages, stream: true };
    if (input.tools?.length) body.tools = input.tools;
    if (input.maxTokens) body.max_tokens = input.maxTokens;
    if (input.effort) body.effort = input.effort;
    const wait = input.sleepFn ?? sleep;
    const signal = input.signal;

    // Retry the connection phase (restarting TwoRoute, 408/425/429/5xx) with backoff + jitter. Nothing has been streamed
    // yet so a retry cannot duplicate output; once a chunk was yielded, errors propagate. A user stop wins immediately.
    for (let attempt = 0; ; attempt++) {
      if (signal?.aborted) throw signal.reason;
      let streamId: string | undefined;
      let yielded = false;
      let failure: { status: number; message: string } | undefined;
      try {
        streamId = (await call<{ streamId: string }>("completions.start", body)).streamId;
        const onAbort = () => void call("completions.cancel", { streamId }).catch(() => undefined);
        signal?.addEventListener("abort", onAbort, { once: true });
        try {
          let after = 0;
          for (;;) {
            if (signal?.aborted) throw signal.reason;
            const res = await call<PollResult>("completions.poll", { streamId, after });
            for (const c of res.chunks) {
              for (const parsed of parseSseChunk(c.data)) {
                if (parsed === "done") continue;
                yielded = true;
                yield parsed;
              }
            }
            after = res.nextAfter;
            if (res.done) {
              if (res.error && res.error.status !== 200) failure = res.error;
              break;
            }
          }
        } finally {
          signal?.removeEventListener("abort", onAbort);
        }
        if (!failure) return;
        if (yielded || !isTransientStatus(failure.status) || attempt >= MAX_RETRIES)
          throw new Error(`tworoute chat ${failure.status}: ${failure.message.slice(0, 300)}`);
        const delay = backoffMs(attempt);
        input.onRetry?.({ attempt: attempt + 1, maxRetries: MAX_RETRIES, delayMs: Math.round(delay), message: `provider returned ${failure.status}` });
        await wait(delay, signal);
      } catch (err) {
        if (signal?.aborted) throw signal.reason ?? err;
        // Errors thrown above for a final failure or after output began are not retried.
        if (failure || yielded || attempt >= MAX_RETRIES) throw err;
        const code = (err as { code?: string }).code;
        // Typed host rejections that retrying cannot fix (bad request, missing delegation…) surface at once.
        if (code && ["invalid_input", "not_found", "no_connection", "permission_denied", "bridge_denied", "capability_denied"].includes(code)) throw err;
        const delay = backoffMs(attempt);
        input.onRetry?.({ attempt: attempt + 1, maxRetries: MAX_RETRIES, delayMs: Math.round(delay), message: (err as Error).message });
        await wait(delay, signal);
      }
    }
  }

  return {
    listModels,
    async getModel(id: string): Promise<ModelInfo | undefined> {
      return (await listModels()).find((m) => m.id === id);
    },
    streamChat,
    /** Quota snapshots for the sidebar (`quotas.list` + `connections.list`). */
    async quotas() {
      const [conns, quotas] = await Promise.all([
        call<Array<{ id: string; name: string; provider: string }>>("connections.list", {}),
        call<{ quotas?: unknown[] }>("quotas.list", {}),
      ]);
      return {
        connections: (Array.isArray(conns) ? conns : []).map((c) => ({ id: c.id, name: c.name, provider: c.provider })),
        quotas: (quotas.quotas ?? []) as Array<{ connectionId: string }>,
      };
    },
  };
}

export type TworouteClient = ReturnType<typeof createTworouteClient>;

/** Connection id whose provider serves `modelId` (ids are "<connection>/<model>"; names usually match provider). */
export function connectionForModel(modelId: string, connections: Array<{ id: string; name: string; provider: string }>): string | null {
  // Model ids carry the connection *name*; quotas reference the connection id.
  const prefix = modelId.split("/")[0]?.toLowerCase() ?? "";
  const exact = connections.find((c) => modelId === c.id || modelId.startsWith(`${c.id}/`) || c.name.toLowerCase() === prefix);
  if (exact) return exact.id;
  if (!prefix) return null;
  const byProvider = connections.filter((c) => c.provider.toLowerCase() === prefix);
  return byProvider.length === 1 ? byProvider[0]!.id : null;
}
