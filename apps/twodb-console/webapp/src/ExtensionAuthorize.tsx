import { useEffect, useState } from "react";
import { Alert, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Field, Select } from "@twodb/blocks";
import { CheckCircle2 } from "lucide-react";

type Workspace = { workspace_id: string; role: string };
type Session = { workspaces: Array<Workspace & { name: string }> };

/** Console-side consent for an Inkeep browser extension. Authorization is a server POST, never a GET redirect. */
export function ExtensionAuthorize({ session }: { session: Session }) {
  const params = new URLSearchParams(window.location.search);
  const redirectUri = params.get("redirect_uri") ?? "";
  const codeChallenge = params.get("code_challenge") ?? "";
  const clientName = params.get("name") ?? "Inkeep extension";
  const requested = params.get("workspaceId") ?? "";
  const workspaces = session.workspaces.filter((workspace) => ["owner", "admin"].includes(workspace.role));
  const [workspaceId, setWorkspaceId] = useState(requested || workspaces[0]?.workspace_id || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [complete, setComplete] = useState(false);

  useEffect(() => {
    void fetch(`/api/extension-auth/validate?redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge=${encodeURIComponent(codeChallenge)}`, { credentials: "include" }).then(async (response) => {
      if (!response.ok) { const body = await response.json(); setError(body.error_description ?? body.error ?? "This extension is not registered on this Console"); }
    }).catch(() => setError("Unable to validate this extension connection"));
  }, []);
  useEffect(() => {
    if (!requested && workspaceId) return;
    if (workspaces.some((workspace) => workspace.workspace_id === workspaceId)) return;
    setWorkspaceId(workspaces[0]?.workspace_id ?? "");
  }, [session.workspaces.length]);

  const authorize = async () => {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/extension-auth/authorize", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ redirectUri, codeChallenge, workspaceId, clientName }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error_description ?? body.error ?? "Unable to authorize this extension");
      setComplete(true);
      window.location.replace(body.redirectUri);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to authorize this extension");
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-svh items-center justify-center bg-stone p-6 font-sans">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Connect Inkeep to Chrome</CardTitle>
          <CardDescription>Allow {clientName} to sync bookmarks and save pages to one workspace.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <Alert tone="info">This creates a revocable API key restricted to Inkeep. Your Console session and passkey are never shared with the extension.</Alert>
          {error && <Alert tone="danger">{error}</Alert>}
          {complete ? (
            <Alert tone="success" className="flex items-center gap-2"><CheckCircle2 className="size-4" /> Connected. You can close this tab.</Alert>
          ) : (
            <>
              <Field label="Workspace" hint="Only workspaces where you are an owner or administrator are available.">
                <Select value={workspaceId} onChange={(event) => setWorkspaceId(event.target.value)} disabled={busy || !workspaces.length}>
                  {workspaces.map((workspace) => <option key={workspace.workspace_id} value={workspace.workspace_id}>{workspace.name}</option>)}
                </Select>
              </Field>
              <div className="flex justify-end gap-2">
                <Button variant="ghost" disabled={busy} onClick={() => window.close()}>Cancel</Button>
                <Button disabled={busy || !workspaceId || Boolean(error)} onClick={() => void authorize()}>{busy ? "Connecting…" : "Allow connection"}</Button>
              </div>
            </>
          )}
          <p className="text-xs text-ink-muted">You can revoke this browser’s access in Settings → API keys. Existing bookmarks stay on this device if you disconnect.</p>
        </CardContent>
      </Card>
    </main>
  );
}
