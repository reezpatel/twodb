import type { LiveConnection } from "../types.js";
export type { LiveConnection } from "../types.js";

export interface ChatMessage {
  /** Tool results are ordinary OpenAI history after an assistant tool call. */
  role: "system" | "user" | "assistant" | "tool";
  /** Plain text, OpenAI-style parts, or null for an assistant tool-call turn. */
  content:
    | string
    | null
    | Array<{
        type: string;
        text?: string;
        file?: { filename?: string; file_data: string };
        image_url?: { url: string } | string;
        document_text?: { name: string; text: string };
        input_audio?: { data: string; format: string };
        video_url?: { url: string };
      }>;
  tool_call_id?: string;
  tool_calls?: Array<{ id?: string; type?: string; function?: { name?: string; arguments?: unknown } }>;
}

/** Callers send either the OpenAI shape ({type:"function", function:{…}}) or a flat {name, description, parameters}. */
export interface ChatTool {
  name?: string;
  description?: string;
  parameters?: Record<string, unknown>;
  type?: "function";
  function?: { name: string; description?: string; parameters?: Record<string, unknown> };
}

export interface CompletionRequest {
  model: string;
  messages: ChatMessage[];
  stream?: boolean;
  temperature?: number;
  max_tokens?: number;
  /** Thinking effort (low|medium|high|max) — forwarded verbatim to providers that support it. */
  effort?: string;
  tools?: ChatTool[];
}

export interface LlmProvider {
  /** Streams the raw upstream response body through unmodified. */
  streamCompletion(connection: LiveConnection, req: CompletionRequest): Promise<Response>;
  /** Best-effort model listing. Providers without a listing API return null. Never throws. */
  listModels?(connection: LiveConnection): Promise<string[] | null>;
}
