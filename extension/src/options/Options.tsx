import { useEffect, useState } from "react";
import { Alert, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, DescriptionList, Field, FormDialog, Switch } from "@twodb/blocks";
import { Download, ExternalLink, RefreshCw, Trash2 } from "lucide-react";
import { downloadBackup, lastSync, openConsole, send, syncSummary, type BackgroundStatus } from "../browser.js";
import { getBackups, type Backup } from "../storage.js";
import { ConnectForm } from "../popup/Popup.js";

export function Options() {
  const [status, setStatus] = useState<BackgroundStatus | null>(null);
  const [backups, setBackups] = useState<Backup[]>([]);
  const [disconnecting, setDisconnecting] = useState(false);
  const [error, setError] = useState("");
  const load = async () => {
    setStatus(await send({ type: "status" }));
    setBackups(await getBackups());
  };
  useEffect(() => {
    void load();
    const listener = (changes: Record<string, unknown>, area: string) => { if (area === "local" && (changes.state || changes.config)) void load(); };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }, []);
  if (!status) return <p className="p-8 text-ink-muted">Loading connection…</p>;
  const config = status.config;
  return (
    <main className="mx-auto flex min-h-svh w-full max-w-3xl flex-col gap-5 bg-paper p-6 font-sans">
      <header><h1 className="text-2xl font-semibold text-ink">Inkeep bookmark sync</h1><p className="mt-1 text-sm text-ink-muted">Two-way sync between Chrome and your Inkeep workspace.</p></header>
      {error && <Alert tone="danger">{error}</Alert>}
      {!config ? <Card><CardHeader><CardTitle>Connect this browser</CardTitle><CardDescription>On first sync, your bookmarks are backed up before merging. Existing items are not deleted.</CardDescription></CardHeader><CardContent><ConnectForm initialBase={status.pendingAuthorization?.base || status.lastBase} initialPendingAuthorization={Boolean(status.pendingAuthorization)} onConnected={() => void load()} /></CardContent></Card> : <>
        <Card><CardHeader><CardTitle>Sync</CardTitle><CardDescription>{config.userName} · {config.workspaceName} · {config.machine}</CardDescription></CardHeader><CardContent className="flex flex-col gap-4">
          {status.state?.lastError && <Alert tone="danger">{status.state.lastError}</Alert>}
          <DescriptionList items={[{ label: "Status", value: status.running ? "Syncing…" : "Ready" }, { label: "Last sync", value: lastSync(status.state!) }, { label: "Activity", value: syncSummary(status.state!) }, { label: "Revision", value: String(status.state?.lastRev ?? 0) }, { label: "Tracked", value: `${Math.max(0, Object.keys(status.state?.snap ?? {}).length - 2)} items` }]} />
          <div className="flex flex-wrap items-center gap-3"><Button onClick={async () => { setError(""); const result = await send({ type: "syncNow" }); if (!result.ok) setError(result.error ?? "Sync failed"); await load(); }} disabled={status.running}><RefreshCw />{status.running ? "Syncing…" : "Sync now"}</Button><label className="flex items-center gap-2 text-sm text-ink"><Switch checked={status.autoSync} onCheckedChange={(checked) => void send({ type: "autoSync", value: checked }).then(load)} />Sync automatically</label></div>
          <p className="text-xs text-ink-muted">Chrome polls every minute while automatic sync is enabled. Browser changes are coalesced before uploading.</p>
        </CardContent></Card>
        <Card><CardHeader><CardTitle>Connection</CardTitle><CardDescription>{config.base}</CardDescription></CardHeader><CardContent className="flex flex-col gap-4">
          <p className="text-sm text-ink-muted">The extension stores only its Inkeep-scoped API key locally. It never stores your Console session or passkey. Disconnecting leaves this browser’s bookmarks unchanged.</p>
          <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => void openConsole(config.base)}><ExternalLink />Manage bookmarks and Deleted items</Button><Button variant="danger" onClick={() => setDisconnecting(true)}><Trash2 />Disconnect</Button></div>
          <p className="text-xs text-ink-muted">To revoke access completely, remove this device’s key in Console Settings → API keys.</p>
        </CardContent></Card>
      </>}
      <Card><CardHeader><CardTitle>Safety backups</CardTitle><CardDescription>The last five JSON exports taken before first sync or large remote deletions.</CardDescription></CardHeader><CardContent className="flex flex-col gap-3">{backups.length ? backups.map((backup) => <div key={`${backup.at}-${backup.label}`} className="flex items-center gap-3 text-sm"><span className="min-w-0 flex-1 truncate text-ink">{backup.label}</span><span className="text-xs text-ink-muted">{new Date(backup.at).toLocaleString()}</span><Button variant="outline" size="sm" onClick={() => downloadBackup(backup)}><Download />Download</Button></div>) : <p className="text-sm text-ink-muted">No backups yet.</p>}</CardContent></Card>
      <FormDialog open={disconnecting} onOpenChange={setDisconnecting} title="Disconnect this browser?" description="Bookmarks on this device stay as they are. Sync will stop; the API key remains in Console until you revoke it." submitLabel="Disconnect" busy={false} onSubmit={() => { void send({ type: "signOut" }).then(async () => { setDisconnecting(false); await load(); }); }}><p className="text-sm text-ink-muted">You can reconnect later with Console sign-in or a new scoped API key.</p></FormDialog>
    </main>
  );
}
