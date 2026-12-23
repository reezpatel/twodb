export type Workbench = {
  id: string;
  slug: string;
  displayName: string;
  ownerUserId: string;
  role: "owner" | "member";
  databaseCountLimit: number | null;
  databaseBytesLimit: number | null;
  physicalDatabaseBytesLimit: number | null;
  storageBytesLimit: number | null;
  maxObjectBytes: number | null;
  status: string;
};

export type Resource = {
  id: string;
  workbenchId: string;
  resource: string;
  logicalName: string;
  internalName: string;
  appSchemaVersion: number;
  status: string;
  databaseBytes: number;
  physicalBytes: number;
};

export type Usage = {
  databaseCount: number;
  databaseBytes: number;
  physicalDatabaseBytes: number;
  storageBytes: number;
  databaseCountLimit: number | null;
  databaseBytesLimit: number | null;
  physicalDatabaseBytesLimit: number | null;
  storageBytesLimit: number | null;
  maxObjectBytes: number | null;
};

export type ApiKey = {
  id: string;
  workbenchId: string;
  name: string;
  prefix: string;
  generation: number;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  expiresAt: string | null;
};

export type OidcClient = {
  id: string;
  name: string;
  clientId: string;
  redirectUris: string[];
  logoUri: string | null;
  clientType: "public" | "confidential";
  hasSecret: boolean;
  createdAt: string;
  updatedAt: string;
};

export type OidcGrant = {
  clientId: string;
  workbenchId: string;
  scopes: string;
  createdAt: string;
  updatedAt: string;
  revokedAt: string | null;
};

export type CreatedWorkbench = { workbench: Workbench };
export type CreatedApiKey = { key: ApiKey; apiKey: string };
export type CreatedOidcClient = { client: OidcClient; clientSecret: string | null };
export type RotatedKey = { apiKey: string; keyPrefix: string; generation: number; previousKeyExpiresAt: string };
export type SystemStatus = {
  name: string;
  version: string;
  authentication: string;
  passkeysEnabled: boolean;
  oidcEnabled: boolean;
  oidcIssuer: string;
  tursoSyncEnabled: boolean;
  publicUrl: string;
};
export type Session = { user: { id: string; email: string; isSuperadmin: boolean }; authentication: string; emailVerified: boolean };

export class HubClient {
  private sequence = 0;

  constructor(private readonly getApiKey?: () => string | null) {}

  async rpc<T>(method: string, params: unknown = {}): Promise<T> {
    const apiKey = this.getApiKey?.();
    const csrf = document.cookie
      .split(";")
      .map((value) => value.trim())
      .find((value) => value.startsWith("hub_csrf="))
      ?.slice("hub_csrf=".length);
    const response = await fetch("/api/rpc/v1", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}), ...(csrf ? { "x-hub-csrf": csrf } : {}) },
      body: JSON.stringify({ id: `web-${++this.sequence}`, method, params, idempotencyKey: crypto.randomUUID() }),
    });
    const body = (await response.json()) as { result?: T; error?: { code: string; message: string; retryable: boolean } };
    if (!response.ok || body.error) throw new HubError(body.error?.message ?? `Hub returned HTTP ${response.status}`, body.error?.code ?? "request_failed");
    return body.result as T;
  }

  login(email: string, password: string) {
    return this.rpc<Session>("auth.login", { email, password });
  }
  session() {
    return this.rpc<Session>("auth.session.get");
  }
  logout() {
    return this.rpc<{ signedOut: boolean }>("auth.logout");
  }
  status() {
    return this.rpc<SystemStatus>("system.status");
  }
  workbenches() {
    return this.rpc<Workbench[]>("workbenches.list");
  }
  createWorkbench(displayName?: string) {
    return this.rpc<CreatedWorkbench>("workbenches.create", { displayName });
  }
  keys(workbenchId: string) {
    return this.rpc<ApiKey[]>("workbenches.keys.list", { workbenchId });
  }
  createKey(workbenchId: string, name: string) {
    return this.rpc<CreatedApiKey>("workbenches.keys.create", { workbenchId, name });
  }
  revokeKey(workbenchId: string, keyId: string) {
    return this.rpc<ApiKey>("workbenches.keys.revoke", { workbenchId, keyId });
  }
  rotateKey(workbenchId: string, keyId?: string, name = "Replacement key", overlapSeconds = 300) {
    return this.rpc<RotatedKey>("workbenches.key.rotate", { workbenchId, keyId, name, overlapSeconds });
  }
  oidcClients() {
    return this.rpc<OidcClient[]>("oidc.clients.list");
  }
  oidcClient(clientId: string) {
    return this.rpc<OidcClient>("oidc.clients.get", { clientId });
  }
  createOidcClient(name: string, redirectUris: string[], publicClient: boolean) {
    return this.rpc<CreatedOidcClient>("oidc.clients.create", { name, redirectUris, public: publicClient });
  }
  rotateOidcSecret(clientId: string) {
    return this.rpc<CreatedOidcClient>("oidc.clients.secret.rotate", { clientId });
  }
  deleteOidcClient(clientId: string) {
    return this.rpc<{ deleted: boolean }>("oidc.clients.delete", { clientId });
  }
  oidcGrants() {
    return this.rpc<OidcGrant[]>("oidc.grants.list");
  }
  revokeOidcGrant(clientId: string, workbenchId: string) {
    return this.rpc<{ revoked: boolean }>("oidc.grants.revoke", { clientId, workbenchId });
  }
  resources(workbenchId: string) {
    return this.rpc<Resource[]>("resources.list", { workbenchId });
  }
  createResource(workbenchId: string, resource: string) {
    return this.rpc<{ resource: Resource; connection: { syncUrl: string; protocol: string } }>("resources.create", { workbenchId, resource, schemaVersion: 1 });
  }
  usage(workbenchId: string) {
    return this.rpc<Usage>("workbenches.usage.get", { workbenchId });
  }
}

export class HubError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
    this.name = "HubError";
  }
}

export function bytes(value: number | null): string {
  if (value === null) return "Unlimited";
  if (value < 1024) return `${value} B`;
  const units = ["KiB", "MiB", "GiB", "TiB"];
  let n = value;
  let unit = -1;
  do {
    n /= 1024;
    unit++;
  } while (n >= 1024 && unit < units.length - 1);
  return `${n.toFixed(n >= 10 ? 1 : 2)} ${units[unit]}`;
}
