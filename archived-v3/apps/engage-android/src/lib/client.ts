// Gateway client for the Engage plugin's HTTP routes: `<console>/apps/engage/<path>` with the API key as
// a Bearer token. A 401/403 means the key was revoked: the session is cleared and the app returns to sign-in.
import { fetch } from "@tauri-apps/plugin-http";
import type { Session, Sms, SmsView } from "./types";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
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

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  if (!transport) throw new ApiError(0, "Sign in first");
  const { session, onUnauthorized } = transport;
  const res = await fetch(`${session.base}/apps/engage/${path}`, {
    method,
    headers: { authorization: `Bearer ${session.apiKey}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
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
  listSms: (view: SmsView, q: string) => call<Sms[]>("GET", `sms?${new URLSearchParams({ view, ...(q ? { q } : {}) })}`),
  markSpam: (smsId: string, spam: boolean) => call<Sms>("POST", "sms/spam", { smsId, spam }),
  deleteSms: (smsId: string) => call<{ ok: boolean }>("POST", "sms/delete", { smsId }),
};
