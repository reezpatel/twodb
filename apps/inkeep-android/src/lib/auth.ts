// Sign-in: the same public-client PKCE flow the Chrome extension uses (console `/authorize` →
// consent in the user's browser → redirect back with `code` → `/api/public-client/exchange` → API key).
// On Android the browser is a Custom Tab bound to a real browser (NativeBridge.openInBrowser, so the
// Console PWA cannot intercept it) and the return trip is the `inkeep://auth` deep link, which the
// Console accepts for this app and MainActivity hands to us through Rust.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { fetch } from "@tauri-apps/plugin-http";
import type { Session } from "./types";
import { diag } from "./diag";

export const DEFAULT_CONSOLE = "https://twodb.unpatch.io";
export const REDIRECT_URI = "inkeep://auth";
/** Tauri event the native side emits when MainActivity receives an `inkeep://` intent (warm path). */
export const DEEP_LINK_EVENT = "inkeep://deep-link";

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

  const promise = (async (): Promise<Session> => {
    const { verifier, challenge } = await pkcePair();
    const url = authorizationUrl(base, { challenge, name: `inkeep-android@${deviceName}`, state });

    // Our MainActivity forwards every `inkeep://…` intent to Rust, which emits it to the WebView as
    // `inkeep://deep-link` and also parks it for `take_deep_link`. The deep-link *plugin* cannot be
    // used for this: its Kotlin side drops any URL whose scheme is not in `plugins.deep-link.mobile`,
    // and we deliberately leave that empty so its build script does not inject intent-filters into
    // every activity in the manifest.
    let onRedirected: (url: string) => void = () => undefined;
    const redirected = new Promise<string>((resolve) => {
      onRedirected = resolve;
    });
    const stop = await listen<string>(DEEP_LINK_EVENT, (e) => {
      if (typeof e.payload === "string" && e.payload.startsWith(REDIRECT_URI)) {
        void diag(`signIn: redirect event state=${new URL(e.payload).searchParams.get("state")?.slice(0, 6)}`);
        onRedirected(e.payload);
      }
    });
    unlisten = stop;
    try {
      // A link parked from an earlier attempt (cancelled after the browser had already redirected,
      // or a cold start that nothing was waiting for) must not short-circuit this one: the state
      // check is the arbiter, so anything that is not for *this* attempt is dropped here.
      const parked = await invoke<string | null>("take_deep_link", { prefix: REDIRECT_URI });
      void diag(`signIn: state=${state.slice(0, 6)} parked=${parked ? new URL(parked).searchParams.get("state")?.slice(0, 6) : "none"}`);
      if (cancelled) throw new Error("Sign-in was cancelled");
      const early = parked && new URL(parked).searchParams.get("state") === state ? parked : null;

      let done: string;
      if (early) {
        done = early;
      } else {
        // Open the Console in a browser Custom Tab bound to a real browser package. A plain
        // ACTION_VIEW is intercepted by the TwoDB PWA when installed (verified app-links), and the
        // standalone PWA window cannot hand the `inkeep://auth` redirect back to us.
        const opened = await invoke<boolean>("open_in_browser_cmd", { url });
        if (!opened) throw new Error("No browser available to sign in");
        done = await redirected;
        // The listener resolved; drain the parked copy so it cannot short-circuit the next attempt.
        await invoke<string | null>("take_deep_link", { prefix: REDIRECT_URI }).catch(() => null);
      }
      if (cancelled) throw new Error("Sign-in was cancelled");

      const result = new URL(done);
      void diag(`signIn: exchanging code=${result.searchParams.get("code")?.slice(0, 6)}`);
      if (result.searchParams.get("state") !== state) throw new Error("Sign-in state did not match; try again");
      if (result.searchParams.get("error")) throw new Error(result.searchParams.get("error_description") ?? result.searchParams.get("error")!);
      const code = result.searchParams.get("code");
      if (!code) throw new Error("Console did not return an authorization code");
      const exchanged = await exchangeCode(base, code, verifier).catch((e) => {
        void diag(`signIn: exchange failed ${String(e)}`);
        throw e;
      });
      return {
        base: normalizeBase(base),
        apiKey: exchanged.apiKey,
        workspaceId: exchanged.workspace.id,
        workspaceName: exchanged.workspace.name,
        userName: exchanged.user.name,
      } satisfies Session;
    } finally {
      unlisten();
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

// ---- session storage (Rust: Keystore-sealed) ------------------------------------------------------------

export const sessionGet = () => invoke<Session | null>("session_get");
export const sessionSave = (session: Session) => invoke<void>("session_save", { session });
export const sessionClear = () => invoke<void>("session_clear");

