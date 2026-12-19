import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { ConsoleDatabase } from "../db/schema.js";
import { randomId } from "../crypto.js";

export const EXTENSION_PLUGIN_ID = "inkeep";
export const EXTENSION_GRANT_TTL_MS = 10 * 60_000;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const same = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};
const string = (value: unknown, max = 300) => (typeof value === "string" && value.length > 0 && value.length <= max ? value : null);

/**
 * First-party native apps that sign in with the same public-client PKCE flow as the extension. Android
 * custom-scheme callbacks cannot be HTTPS, so each app is listed explicitly as `scheme://host`; only
 * that scheme and host are accepted (any path), never an arbitrary custom scheme.
 */
export const NATIVE_CLIENT_CALLBACKS: ReadonlyArray<{ scheme: string; host: string }> = Object.freeze([
  { scheme: "inkeep:", host: "auth" }, // io.twodb.inkeep (Tauri Android app)
  { scheme: "engage:", host: "auth" }, // io.twodb.engage (Tauri Android app)
  { scheme: "membrain:", host: "auth" }, // io.twodb.membrain (Tauri Android app)
]);

function isNativeClientCallback(url: URL): boolean {
  return NATIVE_CLIENT_CALLBACKS.some((allowed) => url.protocol === allowed.scheme && url.hostname === allowed.host);
}

export function extensionRedirectUri(value: unknown): string {
  const raw = string(value, 2048);
  if (!raw) throw new ExtensionAuthError("invalid_request", "A redirect URI is required");
  let url: URL;
  try { url = new URL(raw); } catch { throw new ExtensionAuthError("invalid_redirect", "Invalid redirect URI"); }
  // Public native/web clients: any HTTPS callback, or HTTP on a loopback interface, or an explicitly
  // listed first-party native-app callback scheme. No client preregistration is needed; user consent
  // binds the exact callback to the grant.
  const loopbackHttp = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !loopbackHttp && !isNativeClientCallback(url))
    throw new ExtensionAuthError("invalid_redirect", "Use an HTTPS callback, or HTTP on localhost for development");
  if (url.username || url.password || url.hash) throw new ExtensionAuthError("invalid_redirect", "Redirect credentials and fragments are not allowed");
  return raw;
}

export function pluginScope(value: unknown): string[] {
  let ids = value === undefined ? [EXTENSION_PLUGIN_ID] : value;
  if (typeof value === "string") {
    if (value.trim().startsWith("[")) {
      try { ids = JSON.parse(value); } catch { throw new ExtensionAuthError("invalid_scope", "Plugin scope must be a JSON array or comma-separated IDs"); }
    } else ids = value.split(",");
  }
  if (!Array.isArray(ids) || !ids.length || ids.length > 64 || ids.some((id) => typeof id !== "string" || !/^[a-z][a-z0-9-]{0,62}$/.test(id)))
    throw new ExtensionAuthError("invalid_scope", "Choose at least one installed plugin (at most 64)");
  return [...new Set(ids as string[])];
}


export function pkceChallenge(value: unknown): string {
  const challenge = string(value, 128);
  if (!challenge || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) throw new ExtensionAuthError("invalid_request", "An S256 PKCE challenge is required");
  return challenge;
}

export class ExtensionAuthError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

/** Issues only hashed, short-lived grants and consumes them atomically. No client secret is embedded in the extension. */
export class ExtensionAuthService {
  constructor(private readonly db: ConsoleDatabase, private readonly now = () => new Date()) {}

  async authorize(input: { redirectUri: string; codeChallenge: string; workspaceId: string; userId: string; clientName: string; pluginIds?: string[] }) {
    const code = randomBytes(32).toString("base64url");
    const now = this.now();
    const id = randomId();
    await this.db.insertInto("extension_auth_grant").values({
      id,
      code_hash: hash(code),
      challenge_hash: hash(input.codeChallenge),
      redirect_uri: input.redirectUri,
      workspace_id: input.workspaceId,
      user_id: input.userId,
      client_name: input.clientName,
      plugin_ids_json: JSON.stringify(input.pluginIds ?? [EXTENSION_PLUGIN_ID]),
      created_at: now.toISOString(),
      expires_at: new Date(now.getTime() + EXTENSION_GRANT_TTL_MS).toISOString(),
      consumed_at: null,
    }).execute();
    await this.db.deleteFrom("extension_auth_grant").where("expires_at", "<", new Date(now.getTime() - 86_400_000).toISOString()).execute();
    return { code, id };
  }

  /** Atomically consumes the grant after PKCE verification. A parallel replay cannot issue a second key. */
  async exchange(input: { code: unknown; codeVerifier: unknown }) {
    const code = string(input.code, 128);
    const verifier = string(input.codeVerifier, 128);
    if (!code || !verifier || !/^[A-Za-z0-9_-]{43,128}$/.test(verifier)) throw new ExtensionAuthError("invalid_grant", "Invalid or expired authorization code");
    const consumedAt = this.now().toISOString();
    return this.db.transaction().execute(async (tx) => {
      const result = await tx.updateTable("extension_auth_grant")
        .set({ consumed_at: consumedAt })
        .where("code_hash", "=", hash(code))
        .where("consumed_at", "is", null)
        .where("expires_at", ">", consumedAt)
        .returningAll()
        .executeTakeFirst();
      if (!result) throw new ExtensionAuthError("invalid_grant", "Invalid or expired authorization code");
      // Hash stored challenges too, so a database read never exposes a usable PKCE value.
      const candidate = createHash("sha256").update(createHash("sha256").update(verifier).digest("base64url")).digest("hex");
      if (!same(result.challenge_hash, candidate)) throw new ExtensionAuthError("invalid_grant", "Invalid or expired authorization code");
      const [user, workspace] = await Promise.all([
        tx.selectFrom("console_user").selectAll().where("id", "=", result.user_id).executeTakeFirst(),
        tx.selectFrom("workspace").selectAll().where("id", "=", result.workspace_id).executeTakeFirst(),
      ]);
      if (!user || !workspace) throw new ExtensionAuthError("invalid_grant", "The authorizing user or workspace no longer exists");
      return { grant: result, user, workspace };
    });
  }
}

/** Small fixed-window limiter for public grant exchanges and interactive authorization. */
export class ExtensionAuthRateLimit {
  private readonly windows = new Map<string, { at: number; count: number }>();
  constructor(private readonly limit = 30, private readonly windowMs = 15 * 60_000) {}
  check(key: string): boolean {
    const now = Date.now();
    const current = this.windows.get(key);
    if (!current || now - current.at >= this.windowMs) {
      this.windows.set(key, { at: now, count: 1 });
      if (this.windows.size > 1000) for (const [id, item] of this.windows) if (now - item.at >= this.windowMs) this.windows.delete(id);
      return true;
    }
    current.count++;
    return current.count <= this.limit;
  }
}
