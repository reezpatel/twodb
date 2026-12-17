// Sign-in: the same public-client PKCE flow the Chrome extension uses (console `/authorize` →
// consent in the user's browser → redirect back with `code` → `/api/public-client/exchange` → API key).
// On Android the browser is a Chrome Custom Tab (plugin-opener) and the return trip is the
// `inkeep://auth` deep link, which the Console now accepts for this app.
import { invoke } from "@tauri-apps/api/core";
import { onOpenUrl } from "@tauri-apps/plugin-deep-link";
import { openUrl } from "@tauri-apps/plugin-opener";
import { fetch } from "@tauri-apps/plugin-http";
import type { Session } from "./types";

export const DEFAULT_CONSOLE = "https://twodb.unpatch.io";
export const REDIRECT_URI = "inkeep://auth";

export function normalizeBase(input: string): string {
  let base = input.trim().replace(/\/+$/, "");
  if (base && !/^https?:\/\//.test(base)) base = `https://${base}`;
  return base;
}

/** PKCE verifier/challenge pair generated in the Rust core (CSPRNG). */
export async function pkcePair(): Promise<{ verifier: string; challenge: string }> {
  return invoke<{ verifier: string; challenge: string }>("pkce_pair");
}

/**
 * The Console's interactive consent page (`{base}/authorize`, served by the console webapp — see
 * `apps/twodb-console/webapp/src/ExtensionAuthorize.tsx`). It reads `redirect_uri`, `code_challenge`,
 * `name`, optional `state` and `pluginIds` from the query string, lets the (already signed-in) user
 * pick a workspace, then POSTs `/api/extension-auth/authorize` with the browser session and redirects
 * to `redirect_uri?code=…&state=…`.
 */
export function authorizationUrl(base: string, input: { challenge: string; name: string; state: string; pluginIds?: string[] }) {
  const url = new URL("/authorize", `${normalizeBase(base)}/`);
  url.searchParams.set("redirect_uri", REDIRECT_URI);
  url.searchParams.set("code_challenge", input.challenge);
  url.searchParams.set("name", input.name.slice(0, 100));
  url.searchParams.set("state", input.state);
  url.searchParams.set("pluginIds", (input.pluginIds ?? ["inkeep"]).join(","));
  return url.toString();
}

export interface ExchangeResult {
  apiKey: string;
  workspace: { id: string; name: string };
  user: { name: string };
}

export async function exchangeCode(base: string, code: string, verifier: string): Promise<ExchangeResult> {
  const res = await fetch(`${normalizeBase(base)}/api/public-client/exchange`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, codeVerifier: verifier }),
    connectTimeout: 15_000,
  });
  const body = (await res.json().catch(() => ({}))) as Partial<ExchangeResult> & { error?: string; error_description?: string };
  if (!res.ok || typeof body.apiKey !== "string" || !body.workspace || !body.user)
    throw new Error(body.error_description ?? body.error ?? `Connection failed (${res.status})`);
  return body as ExchangeResult;
}

/**
 * Runs one sign-in attempt. Resolves with the Session after the browser round-trip completes and the
 * code is exchanged; rejects on cancel, a mismatched `state`, or a failed exchange.
 */
export function signIn(base: string, deviceName: string): { cancel: () => void; promise: Promise<Session> } {
  let unlisten: (() => void) | null = null;
  let cancelled = false;
  // CSRF binding for the browser round-trip (the console echoes `state` back unchanged).
  const state = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);

  const promise = (async () => {
    const { verifier, challenge } = await pkcePair();
    const url = authorizationUrl(base, { challenge, name: `inkeep-android@${deviceName}`, state });

    const redirected = new Promise<string>((resolve, reject) => {
      // Warm path: the app is running, the Custom Tab redirects to `inkeep://auth` and the plugin
      // emits `deep-link://new-url`. Cold starts are handled by App boot (`getCurrent`) before a
      // sign-in is even attempted, so this listener is enough here.
      onOpenUrl((urls) => {
        const hit = urls.find((u) => u.startsWith(REDIRECT_URI));
        if (hit) resolve(hit);
      })
        .then((stop) => {
          unlisten = stop;
        })
        .catch(reject);
    });

    await openUrl(url);
    const done = await redirected;
    if (cancelled) throw new Error("Sign-in was cancelled");
    const result = new URL(done);
    if (result.searchParams.get("state") !== state) throw new Error("Sign-in state did not match; try again");
    if (result.searchParams.get("error")) throw new Error(result.searchParams.get("error_description") ?? result.searchParams.get("error")!);
    const code = result.searchParams.get("code");
    if (!code) throw new Error("Console did not return an authorization code");
    const exchanged = await exchangeCode(base, code, verifier);
    return {
      base: normalizeBase(base),
      apiKey: exchanged.apiKey,
      workspaceId: exchanged.workspace.id,
      workspaceName: exchanged.workspace.name,
      userName: exchanged.user.name,
    } satisfies Session;
  })().finally(() => unlisten?.());

  return {
    promise,
    cancel: () => {
      cancelled = true;
      unlisten?.();
    },
  };
}

// ---- session storage (Rust: Keystore-sealed) ------------------------------------------------------------

export const sessionGet = () => invoke<Session | null>("session_get");
export const sessionSave = (session: Session) => invoke<void>("session_save", { session });
export const sessionClear = () => invoke<void>("session_clear");

