import * as React from "react";
import { Search } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "../src/dialog";
import { IconButton } from "../src/icon-button";
import { Input } from "../src/input";
import { Text } from "../src/text";
import { useLargeViewport } from "../src/use-large-viewport";

export interface GlobalSearchItem {
  id: string;
  title: string;
  detail: string;
  kind: string;
  keywords?: string;
  onOpen: () => void;
}

function matches(item: GlobalSearchItem, query: string) {
  return `${item.title} ${item.detail} ${item.keywords ?? ""}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
}

function Results({ items, query, close }: { items: GlobalSearchItem[]; query: string; close: () => void }) {
  const results = query.trim() ? items.filter((item) => matches(item, query)).slice(0, 20) : [];
  if (!query.trim()) return <Text variant="caption" className="p-3">Search all boards and private bookmarks.</Text>;
  if (!results.length) return <Text variant="caption" className="p-3">No pins or bookmarks match this search.</Text>;
  return <ul aria-label="Global search results" className="max-h-80 overflow-y-auto p-1">{results.map((item) => <li key={item.id}><button type="button" className="flex w-full min-w-0 items-start gap-2 rounded-sm px-3 py-2 text-left hover:bg-stone focus-visible:bg-stone" onClick={() => { item.onOpen(); close(); }}><span className="min-w-0 flex-1"><Text className="truncate">{item.title}</Text><Text variant="caption" className="truncate">{item.kind} · {item.detail}</Text></span></button></li>)}</ul>;
}

/** Search across an app, not just the current page. Desktop is a field; mobile is an icon + dialog. */
export function GlobalSearch({ items, label = "Search Keeper" }: { items: GlobalSearchItem[]; label?: string }) {
  const large = useLargeViewport();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const root = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const pointer = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); setQuery(""); } };
    document.addEventListener("pointerdown", pointer); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", pointer); document.removeEventListener("keydown", key); };
  }, []);
  if (!large) return <>
    <IconButton label={label} onClick={() => setOpen(true)}><Search /></IconButton>
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (!next) setQuery(""); }}><DialogContent size="md" showClose={false} className="top-[12%] translate-y-0 gap-0 p-0"><DialogTitle className="sr-only">{label}</DialogTitle><div className="flex items-center gap-2 border-b border-outline px-4"><Search aria-hidden className="size-4" /><input autoFocus aria-label={label} value={query} onChange={(event) => setQuery(event.target.value)} className="typ-body h-12 min-w-0 flex-1 bg-transparent outline-none" placeholder="Search pins and bookmarks…" /></div><Results items={items} query={query} close={() => { setOpen(false); setQuery(""); }} /></DialogContent></Dialog>
  </>;
  return <div ref={root} data-slot="global-search" className="relative w-52 shrink-0 lg:w-64">
    <Input aria-label={label} value={query} onFocus={() => setOpen(true)} onChange={(event) => { setQuery(event.target.value); setOpen(true); }} placeholder="Search pins and bookmarks…" startIcon={<Search />} role="combobox" aria-expanded={open} aria-controls="keeper-global-search-results" autoComplete="off" />
    {open ? <div id="keeper-global-search-results" className="absolute right-0 top-full z-50 mt-1 w-[min(26rem,calc(100vw-2rem))] overflow-hidden rounded-lg border border-outline bg-popover shadow-xl"><Results items={items} query={query} close={() => { setOpen(false); setQuery(""); }} /></div> : null}
  </div>;
}
