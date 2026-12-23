// Sign-in: the same public-client PKCE flow as Inkeep, Engage and the Chrome extension (Console `/authorize` →
// consent in the user's browser → `membrain://auth?code&state` → `/api/public-client/exchange` → API key).
// The Kotlin side opens a Custom Tab pinned to a real browser (never the Console PWA) and parks the
// returning deep link for us.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { fetch } from "@tauri-apps/plugin-http";
import { native } from "./native";
import type { Session } from "./types";

export const DEFAULT_CONSOLE = "https://twodb.unpatch.io";
export const REDIRECT_URI = "membrain://auth";
export const DEEP_LINK_EVENT = "membrain://deep-link";

export function normalizeBase(input: string): string {
  let base = input.trim().replace(/\/+$/, "");
  if (base && !/^https?:\/\//.test(base)) base = `https://${base}`;
  return base;
}

export function authorizationUrl(base: string, input: { challenge: string; name: string; state: string }) {
  const url = new URL("/authorize", `${normalizeBase(base)}/`);
  url.searchParams.set("redirect_uri", REDIRECT_URI);
  url.searchParams.set("code_challenge", input.challenge);
  url.searchParams.set("name", input.name.slice(0, 100));
  url.searchParams.set("state", input.state);
  url.searchParams.set("pluginIds", "membrain");
  return url.toString();
}

async function exchangeCode(base: string, code: string, verifier: string) {
  const res = await fetch(`${normalizeBase(base)}/api/public-client/exchange`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, codeVerifier: verifier }),
    connectTimeout: 15_000,
  });
  const body = (await res.json().catch(() => ({}))) as { apiKey?: string; workspace?: { id: string; name: string }; user?: { name: string }; error?: string; error_description?: string };
  if (!res.ok || typeof body.apiKey !== "string" || !body.workspace || !body.user) throw new Error(body.error_description ?? body.error ?? `Connection failed (${res.status})`);
  return { apiKey: body.apiKey, workspace: body.workspace, user: body.user };
}

/** One sign-in attempt. Rejects on cancel, a mismatched `state`, or a failed exchange. */
export function signIn(base: string, deviceName: string): { cancel: () => void; promise: Promise<Session> } {
  let cancelled = false;
  let unlisten: (() => void) | null = null;
  const state = crypto.randomUUID().replace(/-/g, "");

  const promise = (async (): Promise<Session> => {
    const { verifier, challenge } = await invoke<{ verifier: string; challenge: string }>("pkce_pair");
    let onRedirected: (url: string) => void = () => undefined;
    const redirected = new Promise<string>((resolve) => (onRedirected = resolve));
    unlisten = await listen<string>(DEEP_LINK_EVENT, (e) => typeof e.payload === "string" && e.payload.startsWith(REDIRECT_URI) && onRedirected(e.payload));
    try {
      // Drop a link parked by an earlier attempt: only this attempt's `state` is accepted below.
      await invoke("take_deep_link", { prefix: REDIRECT_URI });
      if (!(await native.openInBrowser(authorizationUrl(base, { challenge, name: `membrain-android@${deviceName}`, state })))) throw new Error("No browser available to sign in");
      const done = new URL(await redirected);
      await invoke("take_deep_link", { prefix: REDIRECT_URI }).catch(() => null);
      if (cancelled) throw new Error("Sign-in was cancelled");
      if (done.searchParams.get("state") !== state) throw new Error("Sign-in state did not match; try again");
      const failure = done.searchParams.get("error");
      if (failure) throw new Error(done.searchParams.get("error_description") ?? failure);
      const code = done.searchParams.get("code");
      if (!code) throw new Error("Console did not return an authorization code");
      const exchanged = await exchangeCode(base, code, verifier);
      return { base: normalizeBase(base), apiKey: exchanged.apiKey, workspaceId: exchanged.workspace.id, workspaceName: exchanged.workspace.name, userName: exchanged.user.name };
    } finally {
      unlisten?.();
      unlisten = null;
    }
  })();

  return {
    promise,
    cancel: () => {
      cancelled = true;
      unlisten?.();
    },
  };
}
