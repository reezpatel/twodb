import { createParser } from "eventsource-parser";
import { antigravityHeaders, antigravityProject, ANTIGRAVITY_BASE_URL, fetchAvailableModels, selectableModelIds } from "../lib/antigravity.js";
import { createGeminiTranslator, signatures } from "./gemini-stream.js";
import type { ChatMessage, CompletionRequest, LlmProvider } from "./types.js";
import type { ConnectionConfig } from "../types.js";

/**
 * Antigravity chat: OpenAI messages/tools ⇄ Google Cloud Code Assist (Gemini `generateContent` envelope).
 * Streaming responses are returned as raw upstream SSE and translated to OpenAI chunks at the edge
 * (completions.ts, via gemini-stream.ts); non-streaming requests are folded into one chat.completion here.
 */

export const SKIP_THOUGHT_SIGNATURE = "skip_thought_signature_validator";
const IDENTITY =
  "You are Antigravity, a powerful agentic AI coding assistant designed by the Google DeepMind team working on Advanced Agentic Coding.\nYou are pair programming with a USER to solve their coding task.";

type Part = Record<string, unknown>;
interface Content {
  role: "user" | "model";
  parts: Part[];
}

const DATA_URL = /^data:([^;,]+);base64,(.*)$/s;
const inline = (url: string): Part | null => {
  const m = DATA_URL.exec(url);
  return m ? { inlineData: { mimeType: m[1], data: m[2] } } : null;
};
const note = (what: string): Part => ({ text: `[${what} omitted: this provider cannot accept it]` });

function userParts(content: ChatMessage["content"]): Part[] {
  if (content == null) return [];
  if (typeof content === "string") return content ? [{ text: content }] : [];
  const out: Part[] = [];
  for (const p of content) {
    if (p.type === "text" && p.text) out.push({ text: p.text });
    else if (p.type === "image_url") {
      const url = typeof p.image_url === "string" ? p.image_url : (p.image_url?.url ?? "");
      out.push(inline(url) ?? note("image"));
    } else if (p.type === "file" && p.file) out.push(inline(p.file.file_data) ?? note("file"));
    else if (p.type === "document_text" && p.document_text) out.push({ text: `<file name="${p.document_text.name.replace(/"/g, "'")}">\n${p.document_text.text}\n</file>` });
    else if (p.type === "input_audio" && p.input_audio) out.push({ inlineData: { mimeType: `audio/${p.input_audio.format}`, data: p.input_audio.data } });
    else if (p.type === "video_url" && p.video_url) out.push(inline(p.video_url.url) ?? note("video"));
  }
  return out;
}

const textOf = (c: ChatMessage["content"]): string =>
  typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => (p.type === "text" ? (p.text ?? "") : "")).join("") : "";

function parseArgs(raw: unknown): Record<string, unknown> {
  if (typeof raw === "object" && raw !== null) return raw as Record<string, unknown>;
  if (typeof raw !== "string" || !raw.trim()) return {};
  try {
    const v = JSON.parse(raw);
    return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : { value: v };
  } catch {
    return {};
  }
}

/** Gemini rejects JSON-schema keys outside its OpenAPI subset. */
const STRIP = new Set(["$schema", "$id", "$ref", "$defs", "definitions", "additionalProperties", "default", "examples", "title", "patternProperties", "const"]);
export function cleanSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(cleanSchema);
  if (typeof schema !== "object" || schema === null) return schema;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (STRIP.has(k)) continue;
    // `properties` is a name→schema map: keep every name, clean each schema
    out[k] = k === "properties" && typeof v === "object" && v !== null ? Object.fromEntries(Object.entries(v).map(([n, s]) => [n, cleanSchema(s)])) : cleanSchema(v);
  }
  return out;
}

const isClaude = (model: string) => /claude/i.test(model);
const isGemini3 = (model: string) => /gemini-3/i.test(model);

export function geminiContents(messages: ChatMessage[], model: string): { system: string; contents: Content[] } {
  const system = messages
    .filter((m) => m.role === "system")
    .map((m) => textOf(m.content))
    .filter(Boolean)
    .join("\n\n");
  const nameById = new Map<string, string>();
  for (const m of messages) for (const tc of m.tool_calls ?? []) if (tc.id && tc.function?.name) nameById.set(tc.id, tc.function.name);
  const contents: Content[] = [];
  const push = (role: Content["role"], parts: Part[]) => {
    if (!parts.length) return;
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts.push(...parts);
    else contents.push({ role, parts });
  };
  for (const m of messages) {
    if (m.role === "system") continue;
    if (m.role === "tool") {
      const name = (m.tool_call_id && nameById.get(m.tool_call_id)) || "tool";
      push("user", [{ functionResponse: { name, id: m.tool_call_id, response: { output: textOf(m.content) } } }]);
    } else if (m.role === "assistant") {
      const parts: Part[] = [];
      const text = textOf(m.content);
      if (text) parts.push({ text });
      for (const tc of m.tool_calls ?? []) {
        if (!tc.function?.name) continue;
        const part: Part = { functionCall: { name: tc.function.name, args: parseArgs(tc.function.arguments), ...(tc.id ? { id: tc.id } : {}) } };
        const sig = (tc.id && signatures.get(tc.id)) || (isClaude(model) ? undefined : SKIP_THOUGHT_SIGNATURE);
        if (sig) part.thoughtSignature = sig;
        parts.push(part);
      }
      push("model", parts);
    } else push("user", userParts(m.content));
  }
  // Gemini requires the conversation to open with a user turn.
  if (contents[0]?.role === "model") contents.unshift({ role: "user", parts: [{ text: "(continue)" }] });
  return { system, contents };
}

export function thinkingConfig(model: string, effort: string | undefined): Record<string, unknown> | undefined {
  if (effort === "off") return undefined;
  const level = effort === "low" || effort === "high" ? effort : effort === "max" ? "high" : "medium";
  const budget = ({ low: 1024, medium: 8192, high: 24576 } as Record<string, number>)[level]!;
  if (isClaude(model)) return /thinking/i.test(model) ? { include_thoughts: true, thinking_budget: budget } : undefined;
  if (isGemini3(model)) return { includeThoughts: true, thinkingLevel: level };
  if (/gemini/i.test(model)) return { includeThoughts: true, thinkingBudget: budget };
  return undefined;
}

export function buildRequest(req: CompletionRequest, project: string) {
  const { system, contents } = geminiContents(req.messages, req.model);
  const thinking = thinkingConfig(req.model, req.effort);
  const budget = Number((thinking?.thinking_budget as number | undefined) ?? 0);
  const generationConfig: Record<string, unknown> = {
    ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
    // Claude thinking needs maxOutputTokens above the thinking budget
    ...(req.max_tokens ? { maxOutputTokens: Math.max(req.max_tokens, budget ? budget + 1024 : 0) } : budget ? { maxOutputTokens: 64000 } : {}),
    ...(thinking ? { thinkingConfig: thinking } : {}),
  };
  const declarations = (req.tools ?? []).map((t) => ({
    name: t.name ?? t.function?.name ?? "",
    description: t.description ?? t.function?.description ?? "",
    parameters: cleanSchema(t.parameters ?? t.function?.parameters ?? { type: "object", properties: {} }),
  }));
  return {
    project,
    model: req.model,
    requestType: "agent",
    userAgent: "antigravity",
    requestId: `agent-${crypto.randomUUID()}`,
    request: {
      contents,
      systemInstruction: { role: "user", parts: [{ text: IDENTITY }, ...(system ? [{ text: system }] : [])] },
      ...(declarations.length ? { tools: [{ functionDeclarations: declarations }], toolConfig: { functionCallingConfig: { mode: "AUTO" } } } : {}),
      ...(Object.keys(generationConfig).length ? { generationConfig } : {}),
    },
  };
}

const accessToken = (config: ConnectionConfig) => config.accessToken ?? config.access_token ?? "";
const base = (url: string) => (url || ANTIGRAVITY_BASE_URL).replace(/\/$/, "");

/** Folds an OpenAI-chunk stream into a single chat.completion body. */
async function toCompletion(upstream: Response, model: string): Promise<Response> {
  const translator = createGeminiTranslator(model);
  let content = "";
  let reasoning = "";
  const calls: Array<{ id: string; type: "function"; function: { name: string; arguments: string } }> = [];
  let finish = "stop";
  let usage: unknown;
  const absorb = (sse: string) => {
    for (const line of sse.split("\n")) {
      if (!line.startsWith("data: ") || line.includes("[DONE]")) continue;
      const chunk = JSON.parse(line.slice(6)) as { choices?: Array<{ delta?: Record<string, any>; finish_reason?: string | null }>; usage?: unknown };
      const choice = chunk.choices?.[0];
      const delta = choice?.delta ?? {};
      if (typeof delta.content === "string") content += delta.content;
      if (typeof delta.reasoning_content === "string") reasoning += delta.reasoning_content;
      for (const tc of delta.tool_calls ?? []) calls[tc.index] = { id: tc.id, type: "function", function: { name: tc.function.name, arguments: tc.function.arguments ?? "" } };
      if (choice?.finish_reason) finish = choice.finish_reason;
      if (chunk.usage) usage = chunk.usage;
    }
  };
  const parser = createParser({ onEvent: (e) => absorb(translator.translate(e.data.trim())) });
  const reader = upstream.body!.getReader();
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parser.feed(decoder.decode(value, { stream: true }));
  }
  absorb(translator.finalize());
  const message = { role: "assistant", content: content || null, ...(reasoning ? { reasoning_content: reasoning } : {}), ...(calls.length ? { tool_calls: calls.filter(Boolean) } : {}) };
  return new Response(
    JSON.stringify({ id: "chatcmpl-tworoute", object: "chat.completion", created: Math.floor(Date.now() / 1000), model, choices: [{ index: 0, message, finish_reason: finish }], usage }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

export const antigravityProvider: LlmProvider = {
  async streamCompletion(connection, req) {
    const token = accessToken(connection.configParsed);
    if (!token) throw new Error("Antigravity connection has no access token — sign in again");
    const url = base(connection.base_url);
    const project = await antigravityProject(connection.configParsed, token, url);
    const upstream = await fetch(`${url}/v1internal:streamGenerateContent?alt=sse`, {
      method: "POST",
      headers: { ...antigravityHeaders(token), accept: "text/event-stream" },
      body: JSON.stringify(buildRequest(req, project)),
    });
    if (req.stream === false && upstream.ok && upstream.body) return toCompletion(upstream, req.model);
    return upstream;
  },

  async listModels(connection) {
    try {
      const token = accessToken(connection.configParsed);
      if (!token) return null;
      const url = base(connection.base_url);
      const project = await antigravityProject(connection.configParsed, token, url);
      return selectableModelIds(await fetchAvailableModels(token, project, url));
    } catch {
      return null;
    }
  },
};
