import { Button, Input } from "@twodb/blocks";
import { useEffect, useState } from "react";
import type { KeeperState } from "../state";
import { message } from "../messages";
import { useKeeper } from "../ui/useKeeper";
import { Empty, ErrorNotice, Header, SavedNotice } from "../ui/Common";
import { Backups, resetWithConfirmation } from "../ui/Backups";
import { Issues } from "../ui/Issues";
import { SearchView } from "../ui/Search";
import "../styles.css";

type AvailableRoot = { id: string; title: string; path: string; disabled: boolean };
export function Options(): React.JSX.Element {
  const { state, loading, error, reload, run, busy } = useKeeper(false);
  const [server, setServer] = useState("");
  const [name, setName] = useState("Chrome");
  const [roots, setRoots] = useState<AvailableRoot[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => { if (state) { setSelected(new Set(state.roots.filter((root) => root.enabled).map((root) => root.chrome_id))); setName(state.profile?.name ?? state.pairing?.name ?? "Chrome"); setServer(state.server ?? ""); } }, [state?.installation_id, state?.profile?.id]);
  useEffect(() => { if (state?.profile) void message<AvailableRoot[]>({ type: "roots" }).then(setRoots).catch(() => setRoots([])); }, [state?.profile?.id]);
  if (loading || !state) return <main className="keeper-shell"><Header state={state} large /><div className="keeper-container"><Empty>Loading settings…</Empty></div></main>;
  const saveRoots = async (): Promise<void> => {
    const result = await run(async () => {
      const oldPaths = new Map(state.roots.map((root) => [root.chrome_id, root.path]));
      await message({ type: "roots.save", roots: roots.map((root) => ({ chrome_id: root.id, path: root.path || oldPaths.get(root.id) || root.title, enabled: selected.has(root.id) })) });
      await message({ type: "sync" });
    });
    if (result !== null) setNotice("Root selection saved. A complete backup and new full reconciliation are required before incremental sync resumes.");
  };
  const revoke = async (): Promise<void> => {
    if (!window.confirm("Revoke this browser’s device key? Sync stops and pending remote work is cancelled. Chrome bookmarks and library content remain.")) return;
    await run(() => message({ type: "revoke" }));
  };
  return <main className="keeper-shell"><Header state={state} large /><div className="keeper-container keeper-stack"><ErrorNotice error={error} /><SavedNotice text={notice} />
    <section className="keeper-section"><div className="keeper-row"><h2>Browser profile</h2><span className="keeper-muted">Installation {state.installation_id.slice(0, 18)}…</span></div>
      <p className="keeper-muted">The hub binds this installation to its limited device key, approving user, and workspace. A profile name is not an identity. Reinstalling creates a fresh profile and requires full reconciliation.</p>
      {!state.profile ? <><label className="keeper-label">Hub origin<Input value={server} onChange={(event) => setServer(event.target.value)} placeholder="https://twodb.example.com" disabled={Boolean(state.pairing)} /></label><label className="keeper-label">Profile name<Input value={name} maxLength={100} onChange={(event) => setName(event.target.value)} disabled={Boolean(state.pairing)} /></label>{state.pairing ? <><div className="keeper-code">{state.pairing.code}</div><p className="keeper-muted">Approve this limited Keeper device in your signed-in TwoDB web or Mac app. The code expires {new Date(state.pairing.expires).toLocaleString()}.</p><div className="keeper-actions"><Button loading={busy} onClick={() => void run(() => message({ type: "pair.poll" }))}>Check approval</Button><Button variant="secondary" onClick={() => void run(() => message({ type: "pair.permission" }))}>Allow hub access</Button></div></> : <Button disabled={!server || !name} loading={busy} onClick={() => void run(() => message({ type: "pair.start", server, name }))}>Start limited device pairing</Button>}</> : <div className="keeper-metric-grid"><Metric label="Profile" value={state.profile.name} /><Metric label="User binding" value={state.profile.owner_id.slice(0, 10)} /><Metric label="Credential" value={state.profile.credential_id.slice(0, 10)} /></div>}
    </section>
    {state.profile ? <>
      <section className="keeper-section"><div className="keeper-row"><h2>Selected Chrome roots</h2><span className="keeper-muted">{selected.size} selected</span></div><p className="keeper-muted">Only complete selected subtrees are mirrored. Chrome’s permission is broad, but Keeper limits reads and writes to these roots plus explicitly managed nodes. Roots must be disjoint. Disabling a root preserves both sides; re-enabling starts a new generation.</p>{roots.length === 0 ? <Empty>Chrome did not expose selectable roots.</Empty> : null}{roots.map((root) => <label className="keeper-root" key={root.id}><input type="checkbox" disabled={root.disabled} checked={selected.has(root.id)} onChange={() => setSelected((current) => { const next = new Set(current); if (next.has(root.id)) next.delete(root.id); else next.add(root.id); return next; })} /><span><strong>{root.title}</strong><span className="keeper-muted" style={{ display: "block" }}>{root.path}{root.disabled ? " · Chrome managed / read-only" : ""}</span></span></label>)}<Button loading={busy} onClick={() => void saveRoots()}>Save roots & reconcile</Button></section>
      <Diagnostics state={state} />
      <section className="keeper-section"><h2>Search</h2><SearchView /></section>
      <Issues state={state} reload={reload} />
      <Backups state={state} />
      <section className="keeper-section keeper-danger-zone"><h2>Connection & local data</h2><p className="keeper-muted">Disconnect pauses sync without revoking the key. Revoke invalidates the hub credential and cancels pending remote apply work. Neither action deletes bookmarks.</p><div className="keeper-actions">{state.disconnected ? <Button onClick={() => void run(() => message({ type: "connect" }))}>Connect</Button> : <Button variant="secondary" onClick={() => void run(() => message({ type: "disconnect" }))}>Disconnect</Button>}<Button variant="outlineDanger" onClick={() => void revoke()}>Revoke device</Button><Button variant="ghost" onClick={() => void run(resetWithConfirmation)}>Reset local data</Button></div></section>
    </> : null}
  </div></main>;
}
function Metric({ label, value }: { label: string; value: string }): React.JSX.Element { return <div className="keeper-metric"><strong style={{ fontSize: 13, overflowWrap: "anywhere" }}>{value}</strong><span>{label}</span></div>; }
export function Diagnostics({ state }: { state: KeeperState }): React.JSX.Element {
  const d = state.diagnostics;
  return <section className="keeper-section"><h2>Sync diagnostics</h2><div className="keeper-metric-grid"><Metric label="Mapped nodes" value={String(d.mapped_nodes)} /><Metric label="Revision" value={String(d.revision)} /><Metric label="Open issues" value={String(d.open_issues)} /><Metric label="Local changes" value={String(d.pending_changes)} /><Metric label="Remote applies" value={String(d.pending_applies)} /><Metric label="Selected roots" value={String(d.selected_roots)} /></div><dl className="keeper-muted"><dt>Last successful sync</dt><dd>{d.last_success_at ? new Date(d.last_success_at).toLocaleString() : "Never"}</dd><dt>Generation</dt><dd>{d.generation ?? "Not established"}</dd><dt>Next retry</dt><dd>{d.next_retry_at ? new Date(d.next_retry_at).toLocaleString() : "Not scheduled"}</dd></dl>{d.last_error ? <p className="keeper-error">{d.last_error_code}: {d.last_error}</p> : null}</section>;
}
