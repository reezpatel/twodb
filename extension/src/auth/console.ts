import { normalizeBase } from "../api/client.js";
import type { Config } from "../sync/types.js";

export type Identity = Pick<typeof chrome.identity, "getRedirectURL" | "launchWebAuthFlow">;
const b64url = (value: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(value))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export async function pkcePair() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  return { verifier, challenge: b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))) };
}

export function authorizationUrl(base: string, input: { challenge: string; redirectUri: string; name: string }) {
  const url = new URL("/authorize/inkeep", `${normalizeBase(base)}/`);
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

export async function exchangeCode(base: string, code: string, verifier: string): Promise<Omit<Config, "base" | "machine">> {
  const res = await fetch(`${normalizeBase(base)}/api/extension-auth/exchange`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, codeVerifier: verifier }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || typeof body.apiKey !== "string" || !body.workspace || !body.user) throw new Error(body.error_description ?? body.error ?? `Connection failed (${res.status})`);
  return { apiKey: body.apiKey, workspaceId: body.workspace.id, workspaceName: body.workspace.name, userName: body.user.name };
}

/** Chrome identity opens only the Console; the resulting scoped key is returned through S256 PKCE. */
export async function ensureConsolePermission(base: string): Promise<void> {
  const origin = `${new URL(normalizeBase(base)).origin}/*`;
  if (!(await chrome.permissions.contains({ origins: [origin] }))) {
    const granted = await chrome.permissions.request({ origins: [origin] });
    if (!granted) throw new Error("Inkeep needs access to your Console URL to sync bookmarks");
  }
}

export async function signIn(base: string, machine: string, identity: Identity = chrome.identity): Promise<Config> {
  base = normalizeBase(base);
  await ensureConsolePermission(base);
  const { verifier, challenge } = await pkcePair();
  const redirectUri = identity.getRedirectURL();
  const done = await identity.launchWebAuthFlow({ url: authorizationUrl(base, { challenge, redirectUri, name: `inkeep-extension@${machine}` }), interactive: true });
  const code = authorizationCode(done, redirectUri);
  return { base, machine, ...(await exchangeCode(base, code, verifier)) };
}
