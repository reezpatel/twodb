import { normalizeBase } from "../api/client.js";
import type { Config } from "../sync/types.js";

export type Identity = Pick<typeof chrome.identity, "getRedirectURL" | "launchWebAuthFlow">;
export type ExtensionPermissions = Pick<typeof chrome.permissions, "contains" | "request">;

const b64url = (value: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(value))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Generate the verifier before the click so the identity launch needs no asynchronous setup. */
export function pkceVerifier(): string {
  return b64url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function pkceChallenge(verifier: string): Promise<string> {
  return b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
}

export async function pkcePair() {
  const verifier = pkceVerifier();
  return { verifier, challenge: await pkceChallenge(verifier) };
}

export function authorizationUrl(base: string, input: { challenge: string; redirectUri: string; name: string }) {
  const url = new URL("/authorize", `${normalizeBase(base)}/`);
  url.searchParams.set("code_challenge", input.challenge);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("name", input.name.slice(0, 100));
  return url.toString();
}

export function authorizationCode(done: string | undefined | null, expectedRedirect: string): string {
  if (!done) throw new Error("Sign-in was cancelled");
  const result = new URL(done);
  const expected = new URL(expectedRedirect);
  if (result.origin !== expected.origin || result.pathname !== expected.pathname) throw new Error("Console returned an unexpected redirect");
  if (result.searchParams.get("error")) throw new Error(result.searchParams.get("error_description") ?? result.searchParams.get("error")!);
  const code = result.searchParams.get("code");
  if (!code) throw new Error("Console did not return an authorization code");
  return code;
}

/** Runs in the worker: extension pages have no CORS access to this endpoint. */
export async function exchangeCode(base: string, code: string, verifier: string): Promise<Omit<Config, "base" | "machine">> {
  const res = await fetch(`${normalizeBase(base)}/api/public-client/exchange`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, codeVerifier: verifier }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || typeof body.apiKey !== "string" || !body.workspace || !body.user) throw new Error(body.error_description ?? body.error ?? `Connection failed (${res.status})`);
  return { apiKey: body.apiKey, workspaceId: body.workspace.id, workspaceName: body.workspace.name, userName: body.user.name };
}

export async function hasConsolePermission(base: string, permissions: Pick<typeof chrome.permissions, "contains"> = chrome.permissions): Promise<boolean> {
  return permissions.contains({ origins: [consoleOrigin(base)] });
}

/** Start this from a trusted gesture. If access already exists, request() resolves harmlessly. */
export async function allowConsoleAccess(base: string, permissions: ExtensionPermissions = chrome.permissions): Promise<void> {
  const origin = consoleOrigin(base);
  // Start both operations before awaiting either: request() must see this click's gesture.
  const current = permissions.contains({ origins: [origin] });
  const requested = permissions.request({ origins: [origin] });
  const [alreadyGranted, requestedGranted] = await Promise.allSettled([current, requested]);
  if ((alreadyGranted.status === "fulfilled" && alreadyGranted.value) || (requestedGranted.status === "fulfilled" && requestedGranted.value)) return;
  if (requestedGranted.status === "rejected") throw requestedGranted.reason;
  if (alreadyGranted.status === "rejected") throw alreadyGranted.reason;
  throw new Error("Inkeep needs access to your Console URL to sync bookmarks");
}

export function consoleOrigin(base: string): string {
  return `${new URL(normalizeBase(base)).origin}/*`;
}

export interface ConsoleAuthorization {
  base: string;
  machine: string;
  code: string;
  codeVerifier: string;
}

/** Serializable PKCE data prepared before the click and sent to the worker. */
export interface PreparedSignIn {
  base: string;
  machine: string;
  redirectUri: string;
  challenge: string;
  codeVerifier: string;
}

/** Prepare during UI initialization or field editing, never in the sign-in event handler. */
export async function prepareSignIn(base: string, machine: string, identity: Pick<Identity, "getRedirectURL"> = chrome.identity): Promise<PreparedSignIn> {
  const normalized = normalizeBase(base);
  const redirectUri = identity.getRedirectURL();
  const { verifier, challenge } = await pkcePair();
  return { base: normalized, machine, redirectUri, challenge, codeVerifier: verifier };
}

/**
 * Runs synchronously up to launchWebAuthFlow in the worker's message event. The worker,
 * not the disposable popup, owns the OAuth callback and the resulting one-time code.
 */
export function launchSignIn(prepared: PreparedSignIn, identity: Identity = chrome.identity): Promise<ConsoleAuthorization> {
  const url = authorizationUrl(prepared.base, { challenge: prepared.challenge, redirectUri: prepared.redirectUri, name: `inkeep-extension@${prepared.machine}` });
  const flow = identity.launchWebAuthFlow({ url, interactive: true });
  return flow.then((done) => ({
    base: prepared.base,
    machine: prepared.machine,
    code: authorizationCode(done, prepared.redirectUri),
    codeVerifier: prepared.codeVerifier,
  }));
}
