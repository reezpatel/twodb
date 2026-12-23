import { useEffect, useState } from "react";
import { Alert, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, DescriptionList, Field, Select } from "@twodb/blocks";
import { CheckCircle2 } from "lucide-react";

type Session = { workspaces: Array<{ workspace_id: string; name: string; role: string }> };
type Plugin = { id: string; name: string };

/** Consent for any public client. User approval binds callback, workspace and plugins; no registration is needed. */
export function ExtensionAuthorize({ session }: { session: Session }) {
  const params = new URLSearchParams(window.location.search);
  const redirectUri = params.get("redirect_uri") ?? "";
  const codeChallenge = params.get("code_challenge") ?? "";
  const clientName = params.get("name") ?? "Third-party application";
  const state = params.get("state") ?? undefined;
  const requested = params.get("workspaceId") ?? "";
  const requestedPlugins = (params.get("pluginIds") ?? params.get("plugins") ?? "inkeep").split(",").filter(Boolean);
  const workspaces = session.workspaces.filter((workspace) => ["owner", "admin"].includes(workspace.role));
  const [workspaceId, setWorkspaceId] = useState(requested || workspaces[0]?.workspace_id || "");
  const [plugins, setPlugins] = useState<Plugin[]>([]);
  const [pluginIds, setPluginIds] = useState<string[]>(requestedPlugins);
  const [validated, setValidated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [complete, setComplete] = useState(false);

  useEffect(() => {
    if (!requested && workspaceId) return;
    if (!workspaces.some((workspace) => workspace.workspace_id === workspaceId)) setWorkspaceId(workspaces[0]?.workspace_id ?? "");
  }, [session.workspaces.length]);
  useEffect(() => {
    const query = new URLSearchParams({ redirect_uri: redirectUri, code_challenge: codeChallenge });
    void fetch(`/api/plugins`, { credentials: "include" })
      .then((response) => response.json())
      .then(async (body) => {
        const available = (body.plugins ?? []).map((plugin: any) => ({ id: plugin.id, name: plugin.name }));
        setPlugins(available);
        const validIds = requestedPlugins.filter((id) => available.some((plugin: Plugin) => plugin.id === id));
        if (validIds.length !== requestedPlugins.length) throw new Error("One or more requested plugins are not installed");
        query.set("pluginIds", JSON.stringify(validIds.length ? validIds : available.length ? [available[0]!.id] : requestedPlugins));
        const validation = await fetch(`/api/extension-auth/validate?${query}`, { credentials: "include" });
        const result = await validation.json();
        if (!validation.ok) throw new Error(result.error_description ?? result.error ?? "Invalid authorization request");
        setValidated(true);
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : "Unable to validate this application"));
  }, []);

  const authorize = async () => {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/extension-auth/authorize", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ redirectUri, codeChallenge, workspaceId, clientName, pluginIds, state }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error_description ?? body.error ?? "Unable to authorize this application");
      setComplete(true);
      window.location.replace(body.redirectUri);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to authorize this application");
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-svh items-center justify-center bg-stone p-6 font-sans">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Connect {clientName}</CardTitle>
          <CardDescription>Allow this application to access your selected workspace and plugins.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <DescriptionList
            items={[
              { label: "Callback", value: <span className="break-all">{redirectUri || "Missing"}</span> },
              { label: "Access", value: "A revocable API key; never your passkey or Console session" },
            ]}
          />
          {error && <Alert tone="danger">{error}</Alert>}
          {complete ? (
            <Alert tone="success" className="flex items-center gap-2">
              <CheckCircle2 className="size-4" /> Connected. You can close this tab.
            </Alert>
          ) : (
            <>
              <Field label="Workspace" hint="Only workspaces where you are an owner or administrator are available.">
                <Select
                  value={workspaceId}
                  onValueChange={setWorkspaceId}
                  disabled={busy || !workspaces.length}
                  options={workspaces.map((workspace) => ({ value: workspace.workspace_id, label: workspace.name }))}
                />
              </Field>
              <Field label="Allowed plugins" hint="Choose at least one. The application can only call declared HTTP routes on these plugins.">
                <div className="flex max-h-48 flex-col gap-2 overflow-y-auto rounded-sm border border-outline p-3">
                  {plugins.map((plugin) => (
                    <label key={plugin.id} className="flex items-center gap-2 text-sm text-ink">
                      <input
                        type="checkbox"
                        checked={pluginIds.includes(plugin.id)}
                        onChange={() => setPluginIds((ids) => (ids.includes(plugin.id) ? ids.filter((id) => id !== plugin.id) : [...ids, plugin.id]))}
                      />
                      {plugin.name}
                    </label>
                  ))}
                </div>
              </Field>
              <div className="flex justify-end gap-2">
                <Button variant="ghost" disabled={busy} onClick={() => window.close()}>
                  Cancel
                </Button>
                <Button disabled={busy || !validated || !workspaceId || !pluginIds.length || Boolean(error)} onClick={() => void authorize()}>
                  {busy ? "Connecting…" : "Allow connection"}
                </Button>
              </div>
            </>
          )}
          <p className="text-xs text-ink-muted">Review the callback before approving. Revoke this application later in Settings → API keys.</p>
        </CardContent>
      </Card>
    </main>
  );
}
