import { createServer, type Server } from "node:http";
import * as oauth from "oauth4webapi";
import { ANTIGRAVITY_OAUTH, loadAntigravityProject } from "./lib/antigravity.js";

/**
 * PKCE sign-in for the subscription providers (Claude Code, Codex). PKCE verifier/challenge/state come from
 * `oauth4webapi` (maintained, spec-conformant); only what is provider-specific stays here: endpoints, the
 * token request encoding (Anthropic takes JSON, OpenAI form-encoding), and how the account id is derived.
 * One loopback listener per provider dispatches by `state`, so several sign-ins can run concurrently.
 */

export type OAuthProviderId = "claude-code" | "codex" | "antigravity";
export type FlowResult =
  | { status: "pending" }
  | { status: "done"; accessToken: string; refreshToken: string; accountId: string | null; expiresAt: number | null }
  | { status: "error"; error: string };
export type PollResult = FlowResult | { status: "unknown" };
export type CompleteResult = PollResult | { status: "invalid_input" };

interface ProviderConfig {
  clientId: string;
  authorizeUrl: string;
  tokenUrl: string;
  callbackPort: number;
  callbackPath: string;
  scopes: string;
  tokenEncoding: "json" | "form";
  /** Public installed-app client secret, sent on code exchange (Google requires it). */
  clientSecret?: string;
  /** Resolves the account id after the token exchange (Antigravity: its Cloud Code project). */
  resolveAccountId?(accessToken: string): Promise<string | null>;
  /** Extra authorize-URL params. */
  authorizeParams?: Record<string, string>;
  signedInTitle: string;
  parseTokens(body: Record<string, unknown>): { expiresAt: number | null; accountId: string | null };
}

const JWT_CLAIM_PATH = "https://api.openai.com/auth";
function accountIdFromJwt(token: unknown): string | null {
  if (typeof token !== "string") return null;
  try {
    const claims = (JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString()) as Record<string, unknown>)[JWT_CLAIM_PATH];
    const id = typeof claims === "object" && claims !== null ? (claims as Record<string, unknown>).chatgpt_account_id : undefined;
    return typeof id === "string" && id ? id : null;
  } catch {
    return null; // not a JWT
  }
}

const PROVIDERS: Record<OAuthProviderId, ProviderConfig> = {
  "claude-code": {
    clientId: "9d1c250a-e61b-44d9-88ed-5944d1962f5e",
    authorizeUrl: "https://claude.ai/oauth/authorize",
    tokenUrl: "https://platform.claude.com/v1/oauth/token",
    callbackPort: 53692,
    callbackPath: "/callback",
    scopes: "org:create_api_key user:profile user:inference user:sessions:claude_code user:mcp_servers user:file_upload",
    tokenEncoding: "json",
    signedInTitle: "Signed in to Claude",
    parseTokens: (body) => ({ expiresAt: typeof body.expires_at === "number" ? body.expires_at : null, accountId: null }),
  },
  codex: {
    clientId: "app_EMoamEEZ73f0CkXaXp7hrann",
    authorizeUrl: "https://auth.openai.com/oauth/authorize",
    tokenUrl: "https://auth.openai.com/oauth/token",
    callbackPort: 1455,
    callbackPath: "/auth/callback",
    scopes: "openid profile email offline_access",
    tokenEncoding: "form",
    authorizeParams: { id_token_add_organizations: "true", codex_cli_simplified_flow: "true", originator: "two-router" },
    signedInTitle: "Signed in to ChatGPT",
    parseTokens: (body) => ({
      expiresAt: typeof body.expires_in === "number" ? Date.now() + body.expires_in * 1000 : null,
      accountId: accountIdFromJwt(body.access_token) ?? accountIdFromJwt(body.id_token),
    }),
  },
  antigravity: {
    clientId: ANTIGRAVITY_OAUTH.clientId,
    clientSecret: ANTIGRAVITY_OAUTH.clientSecret,
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: ANTIGRAVITY_OAUTH.tokenUrl,
    callbackPort: 51121,
    callbackPath: "/oauth-callback",
    scopes: [
      "https://www.googleapis.com/auth/cloud-platform",
      "https://www.googleapis.com/auth/userinfo.email",
      "https://www.googleapis.com/auth/userinfo.profile",
      "https://www.googleapis.com/auth/cclog",
      "https://www.googleapis.com/auth/experimentsandconfigs",
    ].join(" "),
    tokenEncoding: "form",
    authorizeParams: { access_type: "offline", prompt: "consent" },
    signedInTitle: "Signed in to Antigravity",
    parseTokens: (body) => ({ expiresAt: typeof body.expires_in === "number" ? Date.now() + body.expires_in * 1000 : null, accountId: null }),
    resolveAccountId: (token) => loadAntigravityProject(token).catch(() => null),
  },
};

const PENDING_TTL_MS = 5 * 60 * 1000;
interface Flow {
  provider: OAuthProviderId;
  verifier: string;
  createdAt: number;
  result: FlowResult;
}
const flows = new Map<string, Flow>();
const listeners = new Map<OAuthProviderId, Promise<Server>>();
const redirectUri = (c: ProviderConfig) => `http://localhost:${c.callbackPort}${c.callbackPath}`;

async function exchange(flow: Flow, code: string, state: string): Promise<{ status: number; title: string; detail?: string }> {
  const config = PROVIDERS[flow.provider];
  const fields: Record<string, string> = {
    grant_type: "authorization_code",
    client_id: config.clientId,
    ...(config.clientSecret ? { client_secret: config.clientSecret } : {}),
    code, code_verifier: flow.verifier,
    redirect_uri: redirectUri(config),
  };
  try {
    const response = await fetch(config.tokenUrl, {
      method: "POST",
      headers: { "content-type": config.tokenEncoding === "json" ? "application/json" : "application/x-www-form-urlencoded", accept: "application/json" },
      body: config.tokenEncoding === "json" ? JSON.stringify({ ...fields, state }) : new URLSearchParams(fields),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok || typeof body.access_token !== "string" || typeof body.refresh_token !== "string") {
      const reason = String(body.error_description ?? body.error ?? response.status);
      flow.result = {
        status: "error",
        error: `token exchange failed (${response.status}): ${String(body.error ?? body.error_description ?? "invalid response")}`,
      };
      return { status: 502, title: "Token exchange failed", detail: reason };
    }
    const tokens = config.parseTokens(body);
    const accountId = tokens.accountId ?? (config.resolveAccountId ? await config.resolveAccountId(body.access_token) : null);
    flow.result = { status: "done", accessToken: body.access_token, refreshToken: body.refresh_token, ...tokens, accountId };
    return { status: 200, title: config.signedInTitle, detail: "Tokens delivered to Two Router." };
  } catch (error) {
    flow.result = { status: "error", error: (error as Error).message };
    return { status: 502, title: "Token exchange failed", detail: (error as Error).message };
  }
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function listen(provider: OAuthProviderId): Promise<Server> {
  const existing = listeners.get(provider);
  if (existing) return existing;
  const config = PROVIDERS[provider];
  const started = new Promise<Server>((resolve, reject) => {
    const server = createServer((req, res) => {
      const respond = (status: number, title: string, detail?: string) => {
        res.writeHead(status, { "content-type": "text/html; charset=utf-8" });
        res.end(
          `<!doctype html><html><body style="font-family:system-ui;padding:40px;background:#0a0a0c;color:#eee"><h2>${escapeHtml(title)}</h2>${detail ? `<p style="opacity:.7">${escapeHtml(detail)}</p>` : ""}<p style="opacity:.5;font-size:13px">You can close this tab and return to Two Router.</p></body></html>`,
        );
      };
      const url = new URL(req.url ?? "/", "http://localhost");
      if (url.pathname !== config.callbackPath) return respond(404, "Not found");
      const code = url.searchParams.get("code");
      const state = url.searchParams.get("state");
      const flow = state ? flows.get(state) : undefined;
      if (!flow || flow.provider !== provider) return respond(400, "Unknown or expired sign-in", "Start the sign-in again from Two Router.");
      const error = url.searchParams.get("error");
      if (error || !code || !state) {
        flow.result = { status: "error", error: error ?? "missing authorization code" };
        return respond(400, "Sign-in did not complete", error ?? undefined);
      }
      void exchange(flow, code, state).then((page) => respond(page.status, page.title, page.detail));
    });
    server.once("error", reject);
    server.listen(config.callbackPort, "127.0.0.1", () => {
      server.off("error", reject);
      server.unref();
      resolve(server);
    });
  }).catch((error) => {
    listeners.delete(provider);
    throw error;
  });
  listeners.set(provider, started);
  return started;
}

export async function startOAuth(provider: OAuthProviderId): Promise<{ url: string; state: string }> {
  const now = Date.now();
  for (const [state, flow] of flows) if (now - flow.createdAt > PENDING_TTL_MS && flow.result.status === "pending") flows.delete(state);
  await listen(provider);
  const config = PROVIDERS[provider];
  const state = oauth.generateRandomState();
  const verifier = oauth.generateRandomCodeVerifier();
  flows.set(state, { provider, verifier, createdAt: now, result: { status: "pending" } });
  const url = new URL(config.authorizeUrl);
  for (const [key, value] of Object.entries({
    client_id: config.clientId,
    response_type: "code",
    redirect_uri: redirectUri(config),
    scope: config.scopes,
    state,
    code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
    code_challenge_method: "S256",
    ...config.authorizeParams,
  }))
    url.searchParams.set(key, value);
  return { url: url.toString(), state };
}

export function pollOAuth(provider: OAuthProviderId, state: string): PollResult {
  const flow = flows.get(state);
  return flow && flow.provider === provider ? flow.result : { status: "unknown" };
}

/** Manual completion for firewalled loopback callbacks: accepts a pasted callback URL or a `code state` pair. */
export async function completeOAuth(provider: OAuthProviderId, input: string): Promise<CompleteResult> {
  let code: string | null = null;
  let state: string | null = null;
  try {
    const url = new URL(input.trim());
    code = url.searchParams.get("code");
    state = url.searchParams.get("state");
  } catch {
    const parts = input.trim().split(/\s+/);
    if (parts.length === 2) [code, state] = parts;
  }
  if (!code || !state) return { status: "invalid_input" };
  const flow = flows.get(state);
  if (!flow || flow.provider !== provider) return { status: "unknown" };
  if (flow.result.status === "done") return flow.result;
  await exchange(flow, code, state);
  return flow.result;
}
