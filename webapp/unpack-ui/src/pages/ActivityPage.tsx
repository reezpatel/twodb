import { useState } from "react";
import { messageOf, useToasts } from "@twodb/app-kit";
import { Badge, Button, Card, Select, Text } from "@twodb/blocks";
import { History, RefreshCw } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useUnpack } from "../context.tsx";
import { activityText, groupActivity } from "../domain.ts";
import { Header, Link } from "../common.tsx";
import type { ActivityRow } from "../types.ts";

export function ActivityPage({ embedded = false }: { embedded?: boolean } = {}) {
  const { data, query, go, rows } = useUnpack(), { toast } = useToasts(), kind = query.get("kind") ?? "", target = query.get("target") ?? "";
  const first = useQuery({ queryKey: ["unpack", "activity-page", kind, target], queryFn: () => data.activity({ target_kind: kind || undefined, target: target || undefined, count: 60 }) });
  const [more, setMore] = useState<ActivityRow[]>([]), [done, setDone] = useState(false), [busy, setBusy] = useState(false);
  const all = [...(first.data ?? []), ...more];
  const loadMore = async () => {
    const last = all.at(-1); if (!last) return; setBusy(true);
    try { const next = await data.activity({ target_kind: kind || undefined, target: target || undefined, before: last.id, count: 60 }); setMore((old) => [...old, ...next]); if (next.length < 60) setDone(true) }
    catch (e) { toast(messageOf(e), { tone: "error" }) } finally { setBusy(false) }
  };
  const change = (nextKind: string, nextTarget: string) => {
    setMore([]); setDone(false);
    const qs = new URLSearchParams({ ...(nextKind ? { kind: nextKind } : {}), ...(nextTarget ? { target: nextTarget } : {}) }).toString();
    go(`/settings/activity${qs ? `?${qs}` : ""}`);
  };
  return <div className="mx-auto w-full max-w-4xl p-4 md:p-6">{!embedded ? <Header title="Activity" description="Every add, move, stock change and label — newest first." actions={<Button variant="outline" onClick={() => { setMore([]); void first.refetch() }}><RefreshCw /> Refresh</Button>} /> : null}
    <Card className="mb-6 flex flex-wrap items-center gap-3 p-3"><Select value={kind} onValueChange={(value) => change(value, "")} options={[{ value: "", label: "All targets" }, { value: "item", label: "Items" }, { value: "location", label: "Places" }, { value: "bin", label: "Bins" }, { value: "workspace", label: "Workspace / imports" }]} span="auto" aria-label="Filter activity" />{kind === "item" ? <Select value={target} onValueChange={(value) => change(kind, value)} options={[{ value: "", label: "Every item" }, ...(rows?.items ?? []).map((i) => ({ value: i.id, label: i.name }))]} searchable span="auto" /> : null}{kind === "location" ? <Select value={target} onValueChange={(value) => change(kind, value)} options={[{ value: "", label: "Every place" }, ...(rows?.locations ?? []).map((l) => ({ value: l.id, label: l.name }))]} searchable span="auto" /> : null}{kind === "bin" ? <Select value={target} onValueChange={(value) => change(kind, value)} options={[{ value: "", label: "Every bin" }, ...(rows?.bins ?? []).map((b) => ({ value: b.id, label: b.name }))]} searchable span="auto" /> : null}{embedded ? <Button variant="outline" size="sm" className="ml-auto" onClick={() => { setMore([]); void first.refetch() }}><RefreshCw /> Refresh</Button> : null}</Card>
    {first.isPending ? <Text variant="muted">Loading activity…</Text> : first.error ? <Text variant="danger">{messageOf(first.error)}</Text> : !all.length ? <Card><div className="p-10 text-center"><History className="mx-auto mb-3 typ-hint" /><Text variant="muted">Nothing has happened yet.</Text></div></Card> : <div className="space-y-8">{groupActivity(all).map((group) => <section key={group.key} className="grid gap-x-8 gap-y-3 md:grid-cols-[9rem_1fr]"><h2 className="typ-caption-strong md:sticky md:top-0 md:self-start">{group.label}</h2><ol className="relative ml-2 border-l border-outline pl-5">{group.entries.map((row) => <li key={row.id} className="relative pb-5"><span className="absolute top-1.5 -left-[26px] size-2 rounded-full bg-stone-hatch ring-4 ring-paper" /><div className="flex flex-wrap items-center gap-2"><Badge size="sm">{row.action}</Badge>{row.target_kind === "item" || row.target_kind === "location" || row.target_kind === "bin" ? <Link to={`/${row.target_kind === "item" ? "items" : row.target_kind === "location" ? "locations" : "bins"}/${row.target}`} className="typ-body-bold hover:underline">{row.target_name}</Link> : <span className="typ-body-bold">{row.target_name || "Workspace"}</span>}<time className="ml-auto typ-caption">{new Date(row.created_at).toLocaleTimeString()}</time></div>{row.detail && row.detail !== "{}" ? <p className="mt-1 typ-body-muted">{activityText(row)}</p> : null}</li>)}</ol></section>)}</div>}
    {all.length >= 60 && !done ? <div className="mt-8 flex justify-center"><Button variant="outline" loading={busy} onClick={() => void loadMore()}>Load older</Button></div> : done && all.length >= 60 ? <p className="mt-6 text-center typ-caption">Beginning of the activity log.</p> : null}
  </div>;
}
