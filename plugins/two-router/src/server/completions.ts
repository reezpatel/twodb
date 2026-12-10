import { createParser } from "eventsource-parser";
import { createGeminiTranslator } from "./providers/gemini-stream.js";
import { createAnthropicTranslator } from "./providers/anthropic-stream.js";
import { getProvider, getProviderSpec } from "./providers/index.js";
import type { CompletionRequest } from "./providers/types.js";
import { joinUrl } from "./providers/url.js";
import type { LiveConnection } from "./types.js";

/** Pure upstream plumbing: no database, no invocation — callers resolve the connection and log the result. */

export interface Usage {
  inputTokens: number | null;
  outputTokens: number | null;
  toolNames: string[];
}

type UsageShape = { prompt_tokens?: number; completion_tokens?: number; input_tokens?: number; output_tokens?: number };

/** Non-streaming completion: returns the upstream status + body verbatim, with token/tool usage extracted. */
export async function completeOnce(connection: LiveConnection, request: CompletionRequest) {
  const upstream = await getProvider(connection.provider).streamCompletion(connection, { ...request, stream: false });
  const body = await upstream.text();
  const usage: Usage = { inputTokens: null, outputTokens: null, toolNames: [] };
  try {
    const json = JSON.parse(body) as { usage?: UsageShape; choices?: Array<{ message?: { tool_calls?: Array<{ function?: { name?: unknown } }> } }> };
    usage.inputTokens = json.usage?.prompt_tokens ?? json.usage?.input_tokens ?? null;
    usage.outputTokens = json.usage?.completion_tokens ?? json.usage?.output_tokens ?? null;
    if (upstream.ok)
      usage.toolNames = [
        ...new Set(
          (json.choices ?? [])
            .flatMap((choice) => choice.message?.tool_calls ?? [])
            .map((call) => (typeof call.function?.name === "string" ? call.function.name : ""))
            .filter(Boolean),
        ),
      ];
  } catch {
    // Non-JSON error body from upstream — passed through as-is.
  }
  return { ok: upstream.ok, status: upstream.status, contentType: upstream.headers.get("content-type") ?? "application/json", body, usage };
}

/**
 * Streaming completion: every SSE line is handed to `write` (OpenAI-shaped; Anthropic-wire providers are
 * translated at the edge). Usage and streamed tool names are scanned from the same lines. Per-chunk and
 * stateless: a payload split across chunks only loses metrics, it never corrupts the stream.
 */
export async function completeStream(connection: LiveConnection, request: CompletionRequest, write: (text: string) => void, signal?: AbortSignal) {
  const upstream = await getProvider(connection.provider).streamCompletion(connection, request);
  const usage: Usage = { inputTokens: null, outputTokens: null, toolNames: [] };
  const tools = new Set<string>();
  if (!upstream.body) return { ok: upstream.ok, status: upstream.status, usage };
  // Provider errors (and non-streaming replies) are plain bodies, not SSE: hand them back instead of parsing.
  if (!upstream.ok || !(upstream.headers.get("content-type") ?? "").includes("text/event-stream"))
    return { ok: upstream.ok, status: upstream.status, usage, body: (await upstream.text()).slice(0, 4000) };

  const wire = getProviderSpec(connection.provider)?.api;
  const translator = wire === "anthropic" ? createAnthropicTranslator(request.model) : wire === "gemini-cloudcode" ? createGeminiTranslator(request.model) : null;
  const decoder = new TextDecoder();
  const reader = upstream.body.getReader();
  const abort = () => void reader.cancel().catch(() => undefined);
  signal?.addEventListener("abort", abort, { once: true });
  const scan = (data: string) => {
    const payload = data.trim();
    if (!payload || payload === "[DONE]") return;
    try {
      type ToolDelta = { tool_calls?: Array<{ function?: { name?: unknown } }> };
      const evt = JSON.parse(payload) as { usage?: UsageShape; choices?: Array<{ delta?: ToolDelta }>; delta?: ToolDelta; message?: { usage?: UsageShape } };
      const u = evt.usage ?? evt.message?.usage;
      if (u) {
        usage.inputTokens = u.prompt_tokens ?? u.input_tokens ?? usage.inputTokens;
        usage.outputTokens = u.completion_tokens ?? u.output_tokens ?? usage.outputTokens;
      }
      // OpenAI wire: the tool name rides the first delta of each tool_call index, under choices[].delta.
      const calls = [...(evt.choices ?? []).flatMap((choice) => choice.delta?.tool_calls ?? []), ...(evt.delta?.tool_calls ?? [])];
      for (const call of calls) if (typeof call.function?.name === "string" && call.function.name) tools.add(call.function.name);
    } catch {
      // not JSON — ignore
    }
  };
  // eventsource-parser handles CRLF, multi-line data, comments and chunk-boundary splits per the SSE spec.
  // Events are re-emitted in OpenAI shape (Anthropic-wire events are translated) and scanned for usage/tools.
  let doneSent = false;
  const emit = (text: string) => {
    if (text.includes("[DONE]")) doneSent = true;
    write(text);
  };
  const parser = createParser({
    onEvent(event) {
      if (translator) {
        const translated = translator.translate(event.data.trim());
        if (!translated) return;
        emit(translated);
        const first = translated.startsWith("data: ") ? translated.slice(6, translated.indexOf("\n")) : "";
        if (first) scan(first);
      } else {
        write(`data: ${event.data}\n\n`);
        scan(event.data);
      }
    },
  });
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      parser.feed(decoder.decode(value, { stream: true }));
    }
    if (translator) {
      const tail = translator.finalize();
      if (tail) emit(tail);
      if (!doneSent) write("data: [DONE]\n\n");
    }
  } finally {
    signal?.removeEventListener("abort", abort);
  }
  usage.toolNames = [...tools];
  return { ok: upstream.ok, status: upstream.status, usage };
}

/** Whisper-style transcription: the audio is forwarded as multipart to the connection's base URL. */
export async function transcribe(
  connection: LiveConnection,
  input: { filename: string; contentType: string; data: Uint8Array; model: string; language?: string; prompt?: string; responseFormat?: string },
) {
  const form = new FormData();
  form.set("file", new Blob([input.data as BlobPart], { type: input.contentType }), input.filename);
  form.set("model", input.model);
  if (input.language) form.set("language", input.language);
  if (input.prompt) form.set("prompt", input.prompt);
  if (input.responseFormat) form.set("response_format", input.responseFormat);
  const headers: Record<string, string> = {};
  if (connection.configParsed.org && connection.provider === "openai") headers["openai-organization"] = connection.configParsed.org;
  if (connection.api_key && connection.api_key !== "-") headers.authorization = `Bearer ${connection.api_key}`;
  if (connection.configParsed.accessToken) headers.authorization = `Bearer ${connection.configParsed.accessToken}`;
  const upstream = await fetch(joinUrl(connection.base_url, "/audio/transcriptions"), { method: "POST", headers, body: form });
  return { ok: upstream.ok, status: upstream.status, contentType: upstream.headers.get("content-type") ?? "application/json", body: await upstream.text() };
}
