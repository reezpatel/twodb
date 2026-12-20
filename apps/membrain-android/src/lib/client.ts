// Gateway client for the MemBrain plugin: `<console>/apps/membrain/<path>` with the API key as a Bearer
// token. These are the plugin's declared HTTP routes (plugin.json `http.routes`, each mapped to an RPC).
// A 401/403 means the key was revoked: the session is cleared and the app returns to sign-in. Types
// mirror plugins/membrain/src/ui/client.ts.
import { fetch } from "@tauri-apps/plugin-http";
import type { Session } from "./types";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface Message {
  id: string;
  role: string;
  content: string;
  meta: Record<string, unknown> | null;
  createdAt: string;
}
export interface ZiaSession {
  id: string;
  title: string;
  model: string;
  running: boolean;
  compacting: boolean;
  queue: Array<{ id?: string; message?: string }>;
  messages: Message[];
  setupRequired?: string;
}
export interface ZiaSettings {
  id: string;
  instruction: string;
  model: string | null;
  runner: string | null;
  directory: string | null;
}

export interface Transport {
  session: Session;
  onUnauthorized: () => void;
}
let transport: Transport | null = null;
export function setTransport(next: Transport | null) {
  if (transport?.session === next?.session) return;
  transport = next;
}

async function call<T>(path: string, payload: unknown = {}): Promise<T> {
  if (!transport) throw new ApiError(0, "Sign in first");
  const { session, onUnauthorized } = transport;
  const res = await fetch(`${session.base}/apps/membrain/${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${session.apiKey}`, "content-type": "application/json" },
    body: JSON.stringify(payload),
    connectTimeout: 15_000,
  });
  if (res.status === 401 || res.status === 403) onUnauthorized();
  if (!res.ok) {
    const detail = (await res.json().catch(() => ({}))) as { error?: { message?: string } | string; message?: string };
    const message = typeof detail.error === "object" ? detail.error?.message : (detail.message ?? detail.error);
    throw new ApiError(res.status, message || (res.status >= 500 ? "Server error" : "Request failed"));
  }
  return (await res.json()) as T;
}

export const api = {
  open: () => call<ZiaSession>("zia/get"),
  send: (message: string) => call<unknown>("zia/send", { message }),
  stop: () => call<unknown>("zia/stop"),
};
