import type { LlmConnectionRow } from "../db/schema.js";
import type { ConnectionConfig } from "../db/repository.js";

/** A connection with decrypted, parsed config — what adapters receive. */
export type LiveConnection = LlmConnectionRow & { configParsed: ConnectionConfig };

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  /** Plain text, or OpenAI-style parts — `{type:"file", file:{filename, file_data:"data:…;base64,…"}}` carries a PDF. */
  content:
    | string
    | Array<{
        type: string;
        text?: string;
        file?: { filename?: string; file_data: string };
        image_url?: { url: string } | string;
        document_text?: { name: string; text: string };
        input_audio?: { data: string; format: string };
        video_url?: { url: string };
      }>;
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
  /** Streams the raw upstream response body through unmodified — the Gateway/CLI pass it straight to the caller. */
  streamCompletion(connection: LiveConnection, req: CompletionRequest): Promise<Response>;

  /**
   * Best-effort model listing (OpenAI's `GET /models` shape). Providers
   * without a listing API return null and the caller falls back to manual
   * model entry. Never throws — a listing failure shouldn't break anything.
   */
  listModels?(connection: LiveConnection): Promise<string[] | null>;
}
