export interface RpcTransport {
  (input: string | URL, init: RequestInit): Promise<Response>;
}

export class KeeperApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryAfter: number | null;
  constructor(code: string, message: string, status = 0, retryAfter: number | null = null) {
    super(message);
    this.name = "KeeperApiError";
    this.code = code;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export interface PairingStart { code: string; secret: string; expires: number }
export interface PairedKey { key: string; device: string | null; workspace: string }

/** Hub identity, deliberately separate from Keeper's public method map. */
export class HubClient {
  constructor(private readonly transport: RpcTransport = fetch) {}

  async startLimitedPairing(server: string, name: string): Promise<PairingStart> {
    return this.auth(server, "pair", {
      name,
      limits: { calls: ["keeper"], reads: ["keeper"], changes: ["keeper"] },
    });
  }

  async finishLimitedPairing(server: string, secret: string): Promise<PairedKey | null> {
    return this.auth(server, "pair/key", { secret });
  }

  private async auth<T>(server: string, path: string, body: unknown): Promise<T> {
    const response = await request(this.transport, `${server}/api/auth/${path}`, { body: JSON.stringify(body) });
    return readBody<T>(response);
  }
}

export interface RpcConnection { server: string; key: string; signal?: AbortSignal }
type Call = <M extends keyof import("./keeper.generated").KeeperMethods>(
  method: M,
  params: import("./keeper.generated").KeeperMethods[M]["params"],
) => Promise<import("./keeper.generated").KeeperMethods[M]["result"]>;

export class KeeperClient {
  constructor(private readonly connection: RpcConnection, private readonly transport: RpcTransport = fetch) {}
  readonly call: Call = async (method, params) => {
    const response = await request(this.transport, `${this.connection.server}/api/rpc`, {
      headers: { authorization: `Bearer ${this.connection.key}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params, scope: { spaces: [] } }),
      signal: this.connection.signal,
    });
    return readBody(response);
  };
}

export async function revokeKey(server: string, key: string, transport: RpcTransport = fetch): Promise<void> {
  const response = await request(transport, `${server}/api/rpc`, {
    headers: { authorization: `Bearer ${key}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "kernel.sign_out", params: {} }),
  });
  await readBody<void>(response);
}

async function request(transport: RpcTransport, url: string, init: RequestInit): Promise<Response> {
  try {
    return await transport(url, {
      ...init,
      method: "POST",
      headers: { "content-type": "application/json", ...init.headers },
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
    });
  } catch (error) {
    if (error instanceof KeeperApiError) throw error;
    throw new KeeperApiError("connection.lost", "The hub could not be reached.");
  }
}

async function readBody<T>(response: Response): Promise<T> {
  if (!response.ok) throw await responseError(response);
  if (response.status === 204) return undefined as T;
  let body: { result?: T; error?: { message?: string; data?: { code?: string; data?: unknown }; code?: string } };
  try {
    body = (await response.json()) as typeof body;
  } catch {
    throw new KeeperApiError("keeper.invalid", "The hub returned an invalid response.", response.status);
  }
  if (body.error) {
    throw new KeeperApiError(body.error.data?.code ?? body.error.code ?? "internal", safeMessage(body.error.message), response.status);
  }
  return body.result as T;
}

async function responseError(response: Response): Promise<KeeperApiError> {
  const retry = Number(response.headers.get("retry-after"));
  const retryAfter = Number.isFinite(retry) && retry > 0 ? retry * 1000 : null;
  let code = response.status === 401 || response.status === 403 ? "key.revoked" : response.status === 429 ? "too_many_requests" : "connection.lost";
  let message = response.status === 429 ? "The hub asked to retry later." : `The hub returned ${response.status}.`;
  try {
    const body = (await response.json()) as { code?: string; message?: string; error?: { code?: string; message?: string; data?: { code?: string; message?: string } } };
    code = body.error?.data?.code ?? body.error?.code ?? body.code ?? code;
    message = body.error?.data?.message ?? body.error?.message ?? body.message ?? message;
  } catch { /* A proxy error is not Keeper data. */ }
  return new KeeperApiError(code, safeMessage(message), response.status, retryAfter);
}

function safeMessage(message: string | undefined): string {
  const text = message?.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 240);
  return text || "The request could not be completed.";
}

export function publicCredentialId(key: string): string {
  const match = /^tdb_([A-Za-z0-9_-]+)_/.exec(key);
  if (!match?.[1]) throw new KeeperApiError("keeper.invalid", "The hub returned an unsupported device key.");
  return decodeURIComponent(match[1]);
}
