/** Attendee's private loopback API, reached through Dispatch's runner proxy. */
import type { ConnectorHost } from "./types.js";

export class AttendeeError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message);
    this.name = "AttendeeError";
  }
}

export interface AttendeeRequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  path: string;
  body?: unknown;
  timeoutMs?: number;
}

export async function attendeeRequest(host: ConnectorHost, runner: string, port: number, apiKey: string, options: AttendeeRequestOptions): Promise<unknown> {
  if (!/^\/api\/v1\//.test(options.path)) throw new AttendeeError("Invalid Attendee API path", 400);
  let result: { status?: unknown; headers?: Record<string, string>; bodyBase64?: unknown };
  try {
    result = (await host.bridge(
      "dispatch",
      "proxy.http",
      {
        name: runner,
        port,
        method: options.method ?? "GET",
        path: options.path,
        headers: {
          authorization: `Token ${apiKey}`,
          accept: "application/json",
          ...(options.body !== undefined ? { "content-type": "application/json" } : {}),
        },
        ...(options.body !== undefined ? { bodyBase64: Buffer.from(JSON.stringify(options.body)).toString("base64") } : {}),
        timeoutMs: options.timeoutMs ?? 25_000,
      },
      { timeoutMs: (options.timeoutMs ?? 25_000) + 15_000 },
    )) as typeof result;
  } catch (error) {
    const message = (error as Error)?.message ?? String(error);
    throw new AttendeeError(`Attendee runner request failed: ${message.slice(0, 240)}`, /offline|not found/i.test(message) ? 409 : 502);
  }
  const text = Buffer.from(String(result.bodyBase64 ?? ""), "base64").toString("utf8");
  let value: unknown = null;
  if (text) {
    try {
      value = JSON.parse(text);
    } catch {
      value = null;
    }
  }
  if (Number(result.status) < 200 || Number(result.status) >= 300) {
    const detail = value && typeof value === "object" ? ((value as any).detail ?? (value as any).error) : null;
    const message = typeof detail === "string" ? detail : `Attendee API returned HTTP ${Number(result.status) || 502}`;
    throw new AttendeeError(message.slice(0, 400), Number(result.status) || 502);
  }
  return value;
}

export function botId(value: unknown): string {
  const id = String(value ?? "").trim();
  if (!/^bot_[A-Za-z0-9_-]{1,64}$/.test(id)) throw new AttendeeError("botId must be an Attendee bot ID", 400);
  return id;
}

export function objectParam(value: unknown, name: string): Record<string, unknown> | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      throw new AttendeeError(`${name} must be a JSON object`, 400);
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new AttendeeError(`${name} must be a JSON object`, 400);
  const encoded = JSON.stringify(value);
  if (Buffer.byteLength(encoded) > 16 * 1024) throw new AttendeeError(`${name} is too large`, 400);
  return JSON.parse(encoded) as Record<string, unknown>;
}

export function meetingUrl(value: unknown): string {
  const raw = String(value ?? "").trim();
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new AttendeeError("meetingUrl must be an absolute HTTPS meeting URL", 400);
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.href.length > 4096)
    throw new AttendeeError("meetingUrl must be an absolute HTTPS meeting URL", 400);
  return parsed.href;
}

export function dateParam(value: unknown, name: string): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const text = String(value);
  if (!Number.isFinite(Date.parse(text))) throw new AttendeeError(`${name} must be an ISO-8601 timestamp`, 400);
  return new Date(text).toISOString();
}

export function query(params: Record<string, unknown>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  const text = search.toString();
  return text ? `?${text}` : "";
}

/** Keep credentials and meeting query strings out of command results. */
export function publicBot(bot: any): Record<string, unknown> {
  return {
    id: bot?.id,
    state: bot?.state,
    transcriptionState: bot?.transcription_state,
    recordingState: bot?.recording_state,
    joinAt: bot?.join_at ?? null,
    deduplicationKey: bot?.deduplication_key ?? null,
    metadata: bot?.metadata ?? {},
    events: (bot?.events ?? []).map((event: any) => ({ type: event.type, subType: event.sub_type ?? null, createdAt: event.created_at })),
  };
}

export function publicPage(value: any, mapper: (value: any) => unknown = (entry) => entry) {
  let nextCursor: string | null = null;
  if (typeof value?.next === "string") {
    try {
      nextCursor = new URL(value.next).searchParams.get("cursor");
    } catch {
      nextCursor = null;
    }
  }
  return { results: (value?.results ?? []).map(mapper), nextCursor };
}
