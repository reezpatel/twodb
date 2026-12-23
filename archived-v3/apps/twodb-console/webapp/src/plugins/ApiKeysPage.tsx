import { useCallback, useEffect, useState } from "react";
import { Copy, KeyRound, Trash2 } from "lucide-react";
import { Badge, Button, Card, CardContent, CardHeader, Input } from "@twodb/blocks";
import type { PluginSummary } from "./types";

type ApiKey = {
  id: string;
  name: string;
  prefix: string;
  spaceIds: string[];
  pluginIds: string[];
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
};
type Space = { id: string; name: string };

const request = async (path: string, init?: RequestInit) => {
  const response = await fetch(path, { credentials: "include", ...init, headers: { "content-type": "application/json", ...init?.headers } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? "Request failed");
  return body;
};

/** Workspace API keys for the plugin HTTP gateway (`/apps/<plugin>/…`). The secret is shown exactly once. */
export function ApiKeysPage({
  workspaceId,
  spaces,
  plugins,
  canManage,
}: {
  workspaceId: string;
  spaces: Space[];
  plugins: PluginSummary[];
  canManage: boolean;
}) {
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [name, setName] = useState("");
  const [spaceIds, setSpaceIds] = useState<string[]>([]);
  const [pluginIds, setPluginIds] = useState<string[]>([]);
  const [expires, setExpires] = useState("");
  const [created, setCreated] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const base = `/api/workspaces/${encodeURIComponent(workspaceId)}/api-keys`;

  const load = useCallback(async () => {
    if (!workspaceId || !canManage) return;
    try {
      setKeys((await request(base)).keys);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load API keys");
    }
  }, [base, workspaceId, canManage]);
  useEffect(() => {
    void load();
  }, [load]);

  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((item) => item !== id) : [...list, id]);
  const create = async () => {
    setBusy(true);
    setError("");
    try {
      const result = await request(base, {
        method: "POST",
        body: JSON.stringify({ name, spaceIds, pluginIds, expiresInDays: expires ? Number(expires) : undefined }),
      });
      setCreated(result.key);
      setName("");
      setSpaceIds([]);
      setPluginIds([]);
      setExpires("");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to create API key");
    } finally {
      setBusy(false);
    }
  };
  const revoke = async (key: ApiKey) => {
    if (!window.confirm(`Revoke "${key.name}"? Clients using it stop working immediately.`)) return;
    try {
      await request(`${base}/${encodeURIComponent(key.id)}`, { method: "DELETE" });
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to revoke API key");
    }
  };
  const httpPlugins = plugins.filter((plugin) => plugin.status === "active");

  if (!canManage)
    return (
      <div className="plugin-info-state settings-empty">
        <KeyRound size={22} />
        <h1>API keys</h1>
        <p>Only workspace owners and admins can manage API keys.</p>
      </div>
    );

  return (
    <div className="plugin-info-page">
      <h1>API keys</h1>
      <p>
        Keys authenticate programmatic clients (for example OpenAI SDKs pointed at <code>/apps/two-router/v1</code>) against this workspace. A key can be
        narrowed to Spaces and plugins, and never grants console access.
      </p>
      {error ? <div className="error-banner">{error}</div> : null}
      {created ? (
        <Card>
          <CardHeader>Copy your new key now — it will not be shown again</CardHeader>
          <CardContent>
            <code style={{ wordBreak: "break-all" }}>{created}</code>
            <div style={{ marginTop: 8, display: "flex", gap: 8 }}>
              <Button size="sm" onClick={() => void navigator.clipboard.writeText(created)}>
                <Copy size={14} /> Copy
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setCreated(null)}>
                Done
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : null}
      <Card>
        <CardHeader>Create key</CardHeader>
        <CardContent>
          <div style={{ display: "grid", gap: 12, maxWidth: 520 }}>
            <Input placeholder="Name (e.g. Cursor on laptop)" value={name} maxLength={100} onChange={(event) => setName(event.target.value)} />
            <fieldset>
              <legend>Spaces (none selected = every Space)</legend>
              {spaces.map((space) => (
                <label key={space.id} style={{ display: "block" }}>
                  <input type="checkbox" checked={spaceIds.includes(space.id)} onChange={() => setSpaceIds(toggle(spaceIds, space.id))} /> {space.name}
                </label>
              ))}
            </fieldset>
            <fieldset>
              <legend>Plugins (none selected = every plugin that exposes HTTP)</legend>
              {httpPlugins.map((plugin) => (
                <label key={plugin.id} style={{ display: "block" }}>
                  <input type="checkbox" checked={pluginIds.includes(plugin.id)} onChange={() => setPluginIds(toggle(pluginIds, plugin.id))} /> {plugin.name}
                </label>
              ))}
            </fieldset>
            <label>
              Expires in (days, optional) <Input type="number" min={1} max={3650} value={expires} onChange={(event) => setExpires(event.target.value)} />
            </label>
            <Button disabled={busy || !name.trim()} onClick={() => void create()}>
              Create API key
            </Button>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>Keys</CardHeader>
        <CardContent>
          {keys.length === 0 ? <p>No API keys yet.</p> : null}
          {keys.map((key) => (
            <div key={key.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "8px 0", borderBottom: "1px solid var(--outline)" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <strong>{key.name}</strong> <code>{key.prefix}…</code> {key.revokedAt ? <Badge tone="warning">revoked</Badge> : null}
                <div style={{ fontSize: 12, opacity: 0.7 }}>
                  {key.spaceIds.length ? `${key.spaceIds.length} Space(s)` : "all Spaces"} · {key.pluginIds.length ? key.pluginIds.join(", ") : "all plugins"} ·
                  created {new Date(key.createdAt).toLocaleDateString()} · {key.lastUsedAt ? `used ${new Date(key.lastUsedAt).toLocaleString()}` : "never used"}
                  {key.expiresAt ? ` · expires ${new Date(key.expiresAt).toLocaleDateString()}` : ""}
                </div>
              </div>
              {!key.revokedAt ? (
                <Button size="sm" variant="ghost" aria-label={`Revoke ${key.name}`} onClick={() => void revoke(key)}>
                  <Trash2 size={14} />
                </Button>
              ) : null}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
