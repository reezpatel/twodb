import { Activity, Check, ChevronDown, ChevronUp, Copy, FileArchive, Minus, Server, Upload, X } from "lucide-react";
import { useState } from "react";
import { Badge, Button, IconButton, Meter, Text } from "../../src";
import { open } from "../particle";

interface Work {
  id: string;
  title: string;
  detail: string;
  progress: number;
  value: string;
  icon: React.ReactNode;
}

const work: Work[] = [
  { id: "upload", title: "Uploading 4 items", detail: "My Files / Projects / Atlas", progress: 0.72, value: "24.8 MB of 34.4 MB", icon: <Upload /> },
  { id: "copy", title: "Copy to Atlas launch", detail: "12 items · Projects / Atlas", progress: 0.64, value: "1.8 GB of 2.8 GB", icon: <Copy /> },
  { id: "scan", title: "Scan Media archive", detail: "Server mount · 1,248 files", progress: 0.38, value: "476 of 1,248 files", icon: <Server /> },
];

/** Persistent background-work tray. Collapsing never pauses or dismisses the work. */
export function ActivityTray({ initialOpen = false }: { initialOpen?: boolean }) {
  const [expanded, setExpanded] = useState(initialOpen);
  const [minimized, setMinimized] = useState(false);
  const [cancelled, setCancelled] = useState<Set<string>>(new Set());
  const running = work.filter((item) => !cancelled.has(item.id));
  if (minimized) return <div className="fixed right-4 bottom-20 z-40 sm:right-6 sm:bottom-24"><button className="relative grid size-12 place-items-center rounded-full border border-outline bg-elevation-3 text-ink shadow-lg outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep" aria-label="Show background activity" title="Show background activity" onClick={() => { setMinimized(false); setExpanded(true); }}><Activity className="size-5" />{running.length ? <span className="typ-caption-strong absolute -top-1 -right-1 grid size-5 place-items-center rounded-full bg-ink text-paper">{running.length}</span> : null}</button></div>;
  return <section aria-label="Background activity" className="fixed right-4 bottom-20 z-40 flex w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-lg border border-outline bg-elevation-3 shadow-xl sm:right-6 sm:bottom-24">
    <header className="flex items-center gap-2 border-b border-outline px-3 py-2.5"><Activity className="size-4 shrink-0" /><Text type="body-bold" className="min-w-0 flex-1">Activity</Text><Badge size="sm" tone={running.length ? "info" : "neutral"}>{running.length ? `${running.length} running` : "Up to date"}</Badge><IconButton size="sm" label={expanded ? "Collapse activity" : "Expand activity"} onClick={() => setExpanded(!expanded)}>{expanded ? <ChevronDown /> : <ChevronUp />}</IconButton><IconButton size="sm" label="Minimize activity to an icon" onClick={() => setMinimized(true)}><Minus /></IconButton></header>
    {expanded ? <div className="max-h-[min(26rem,calc(100dvh-9rem))] overflow-y-auto p-3"><div className="grid gap-3">{running.map((item) => <div className="grid gap-2 rounded-md border border-outline p-3" key={item.id}><div className="flex items-start gap-2"><span className="typ-body grid size-7 shrink-0 place-items-center rounded-md bg-elevation-3 [&_svg]:size-4">{item.icon}</span><div className="min-w-0 flex-1"><Text type="body" className="truncate">{item.title}</Text><Text type="caption" className="mt-0.5 truncate">{item.detail}</Text></div><IconButton size="sm" label={`Cancel ${item.title}`} onClick={() => setCancelled((before) => new Set(before).add(item.id))}><X /></IconButton></div><Meter label={`${item.title} progress`} part={item.progress} value={item.value} /></div>)}{cancelled.size ? <Text type="caption">{cancelled.size} mock {cancelled.size === 1 ? "operation" : "operations"} cancelled</Text> : null}<div className="flex items-center gap-2 rounded-md border border-outline p-3"><Check className="size-4 shrink-0 typ-success" /><Text type="caption" className="min-w-0 flex-1">Move to Projects completed · 3 items</Text></div><div className="flex items-center gap-2 rounded-md border border-outline p-3"><FileArchive className="size-4 shrink-0" /><Text type="caption" className="min-w-0 flex-1">Atlas launch assets.zip is ready</Text><Button variant="ghost" size="sm" onClick={() => open("/twodrive/archives/atlas-launch")}>View</Button></div></div><div className="flex items-center justify-between gap-2 border-t border-outline pt-3"><Button variant="ghost" size="sm" onClick={() => open("/twodrive/activity")}>View all activity</Button></div></div> : <div className="px-3 pb-3"><Text type="caption">{running.length ? `${running.length} background ${running.length === 1 ? "operation" : "operations"} in progress` : "No background work is running."}</Text></div>}
  </section>;
}
