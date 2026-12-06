import type { Config } from "./types.js";

const b64url = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

/** SSO: same consent page + PKCE exchange as `twodb auth`, but the redirect is the extension's chromiumapp.org URL. */
export async function signIn(base: string, machine: string): Promise<Config> {
  base = base.replace(/\/+$/, "");
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const redirectUri = chrome.identity.getRedirectURL();
  const url = new URL(base + "/cli-auth");
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("name", `twopin-extension@${machine}`.slice(0, 100));
  const done = await chrome.identity.launchWebAuthFlow({ url: url.toString(), interactive: true });
  if (!done) throw new Error("sign-in cancelled");
  const code = new URL(done).searchParams.get("code");
  if (!code) throw new Error("no code returned");
  const res = await fetch(base + "/cli/exchange", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, codeVerifier: verifier }),
  });
  const body = (await res.json().catch(() => ({}))) as { apiKey?: string; info?: { user: string; workspace: string; workspaceId: string }; error?: string };
  if (!res.ok || !body.apiKey || !body.info) throw new Error(body.error ?? `exchange failed (${res.status})`);
  return { base, apiKey: body.apiKey, workspaceId: body.info.workspaceId, workspaceName: body.info.workspace, userName: body.info.user, machine };
}
