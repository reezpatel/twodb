import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CodeBlock,
  Field,
  Input,
  NativeSelect,
  Textarea,
} from "@twodb/blocks";
import { Globe2, KeyRound, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { ApiKey, CreatedOidcClient, HubClient, OidcClient, OidcGrant, SystemStatus, Workbench } from "./client";
import { SecretDialog } from "./SecretDialog";

export function ApiKeyManager({
  client,
  workbench,
  onError,
  onSecret,
}: {
  client: HubClient;
  workbench: Workbench;
  onError: (message: string) => void;
  onSecret: (title: string, value: string, detail: string) => void;
}) {
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      setKeys(await client.keys(workbench.id));
    } catch (error) {
      onError(error instanceof Error ? error.message : "Could not load API keys");
    }
  }, [client, workbench.id, onError]);
  useEffect(() => {
    void load();
  }, [load]);
  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const created = await client.createKey(workbench.id, name);
      onSecret(`${created.key.name} API key`, created.apiKey, `Full access to ${workbench.displayName}. This key is independent of other workbench keys.`);
      setName("");
      await load();
    } catch (error) {
      onError(error instanceof Error ? error.message : "Could not create API key");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <KeyRound className="size-4" />
          API keys
        </CardTitle>
        <CardDescription>Independent full-access credentials for this workbench. Revoking one does not affect the others.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <form className="flex flex-wrap items-end gap-2" onSubmit={create}>
          <div className="min-w-48 flex-1">
            <Field label="Key name" hint="For example Android, CI or production server.">
              <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={60} required placeholder="Android application" />
            </Field>
          </div>
          <Button type="submit" loading={busy}>
            <Plus />
            Create API key
          </Button>
        </form>
        {keys.map((key) => (
          <div key={key.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-outline pt-3">
            <div>
              <div className="flex items-center gap-2">
                <strong className="text-sm text-ink">{key.name}</strong>
                <Badge tone={key.revokedAt || (key.expiresAt && new Date(key.expiresAt) < new Date()) ? "neutral" : "success"}>
                  {key.revokedAt ? "Revoked" : key.expiresAt && new Date(key.expiresAt) < new Date() ? "Expired" : "Active"}
                </Badge>
              </div>
              <p className="mt-1 font-mono text-xs text-ink-muted">
                {key.prefix} · created {new Date(key.createdAt).toLocaleDateString()}
              </p>
            </div>
            {!key.revokedAt && !(key.expiresAt && new Date(key.expiresAt) < new Date()) ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const rotated = await client.rotateKey(workbench.id, key.id, `${key.name} replacement`);
                      onSecret(
                        `${rotated.keyPrefix} replacement API key`,
                        rotated.apiKey,
                        `Generation ${rotated.generation}. The selected key expires at ${rotated.previousKeyExpiresAt}.`,
                      );
                      await load();
                    } catch (error) {
                      onError(error instanceof Error ? error.message : "Could not rotate API key");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Rotate
                </Button>
                <Button
                  variant="outlineDanger"
                  size="sm"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await client.revokeKey(workbench.id, key.id);
                      await load();
                    } catch (error) {
                      onError(error instanceof Error ? error.message : "Could not revoke API key");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <Trash2 />
                  Revoke
                </Button>
              </div>
            ) : null}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export function Applications({
  client,
  status,
  workbenches,
  onError,
  onSecret,
}: {
  client: HubClient;
  status: SystemStatus | null;
  workbenches: Workbench[];
  onError: (message: string) => void;
  onSecret: (title: string, value: string, detail: string) => void;
}) {
  const [apps, setApps] = useState<OidcClient[]>([]);
  const [grants, setGrants] = useState<OidcGrant[]>([]);
  const [name, setName] = useState("");
  const [redirect, setRedirect] = useState("http://localhost:3000/auth/callback");
  const [publicClient, setPublicClient] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const [clients, grants] = await Promise.all([client.oidcClients(), client.oidcGrants()]);
      setApps(clients);
      setGrants(grants);
    } catch (error) {
      onError(error instanceof Error ? error.message : "Could not load applications");
    }
  }, [client, onError]);
  useEffect(() => {
    void load();
  }, [load]);
  const reveal = (created: CreatedOidcClient) => {
    if (created.clientSecret)
      onSecret(
        `${created.client.name} client secret`,
        created.clientSecret,
        `Client ID: ${created.client.clientId}. Add this secret only to the application's server.`,
      );
  };
  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const created = await client.createOidcClient(
        name,
        redirect
          .split(/\r?\n/)
          .map((uri) => uri.trim())
          .filter(Boolean),
        publicClient,
      );
      reveal(created);
      setName("");
      await load();
    } catch (error) {
      onError(error instanceof Error ? error.message : "Could not register application");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-5">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Globe2 className="size-5" />
            Connect an application with OIDC
          </CardTitle>
          <CardDescription>Hub signs users in and grants the application access to one workbench they choose.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <Alert tone="info" title="Authorization code + PKCE">
            Every application uses S256 PKCE. Confidential applications also authenticate with their client secret. Redirect URIs must match exactly.
          </Alert>
          <CodeBlock
            lang="json"
            copyable
            code={`Issuer\n${status?.oidcIssuer ?? location.origin}\n\nDiscovery\n${status?.oidcIssuer ?? location.origin}/api/.well-known/openid-configuration\n\nScopes\nopenid profile email workbench`}
          />
          <form className="grid gap-4" onSubmit={create}>
            <Field label="Application name">
              <Input value={name} onChange={(event) => setName(event.target.value)} required maxLength={80} placeholder="My application" />
            </Field>
            <Field label="Redirect URIs" hint="One per line. HTTPS required except for loopback development.">
              <Textarea value={redirect} onChange={(event) => setRedirect(event.target.value)} required />
            </Field>
            <Field label="Client type">
              <NativeSelect value={publicClient ? "public" : "confidential"} onChange={(event) => setPublicClient(event.target.value === "public")}>
                <option value="confidential">Server application (client secret)</option>
                <option value="public">Browser / native application (PKCE only)</option>
              </NativeSelect>
            </Field>
            <Button type="submit" loading={busy}>
              <Plus />
              Register application
            </Button>
          </form>
        </CardContent>
      </Card>
      {apps.map((app) => (
        <Card key={app.id}>
          <CardHeader>
            <CardTitle className="flex items-center justify-between gap-2">
              <span>{app.name}</span>
              <Badge tone="neutral">{app.clientType}</Badge>
            </CardTitle>
            <CardDescription>{app.clientId}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3">
            <CodeBlock lang="shell" copyable code={app.redirectUris.join("\n")} />
            <div className="flex flex-wrap gap-2">
              {app.hasSecret ? (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      reveal(await client.rotateOidcSecret(app.clientId));
                      await load();
                    } catch (error) {
                      onError(error instanceof Error ? error.message : "Could not rotate secret");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <KeyRound />
                  Rotate secret
                </Button>
              ) : null}
              <Button
                variant="outlineDanger"
                size="sm"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await client.deleteOidcClient(app.clientId);
                    await load();
                  } catch (error) {
                    onError(error instanceof Error ? error.message : "Could not remove application");
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <Trash2 />
                Remove application
              </Button>
            </div>
          </CardContent>
        </Card>
      ))}
      <Card>
        <CardHeader>
          <CardTitle>Authorized application access</CardTitle>
          <CardDescription>Revoke a grant and its outstanding tokens. Your workbench API keys are not changed.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {grants
            .filter((grant) => !grant.revokedAt)
            .map((grant) => (
              <div key={`${grant.clientId}:${grant.workbenchId}`} className="flex flex-wrap items-center justify-between gap-3 border-t border-outline pt-3">
                <div>
                  <p className="text-sm font-medium text-ink">{apps.find((app) => app.clientId === grant.clientId)?.name ?? grant.clientId}</p>
                  <p className="text-xs text-ink-muted">
                    {workbenches.find((workbench) => workbench.id === grant.workbenchId)?.displayName ?? grant.workbenchId}
                  </p>
                </div>
                <Button
                  variant="outlineDanger"
                  size="sm"
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await client.revokeOidcGrant(grant.clientId, grant.workbenchId);
                      await load();
                    } catch (error) {
                      onError(error instanceof Error ? error.message : "Could not revoke grant");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <ShieldCheck />
                  Revoke access
                </Button>
              </div>
            ))}
        </CardContent>
      </Card>
    </div>
  );
}
