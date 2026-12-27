import * as React from "react";
import { Search } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "../src/dialog";

export interface CommandItem { id: string; label: string; description?: string; onSelect?: () => void }
export function CommandPalette({ open, onOpenChange, items, label = "Commands" }: { open: boolean; onOpenChange: (open: boolean) => void; items: CommandItem[]; label?: string }) {
 const [query, setQuery] = React.useState(""); const filtered = items.filter((item) => `${item.label} ${item.description ?? ""}`.toLowerCase().includes(query.toLowerCase()));
 return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent size="md" showClose={false} className="top-[15%] translate-y-0 gap-0 p-0"><DialogTitle className="sr-only">{label}</DialogTitle><div className="flex items-center gap-2 border-b border-outline px-4"><Search className="size-4" /><input aria-label={`Search ${label}`} value={query} onChange={(event) => setQuery(event.target.value)} className="typ-body h-12 min-w-0 flex-1 bg-transparent outline-none" placeholder="Type a command or search…" /></div><div role="listbox" aria-label={label} className="max-h-80 overflow-y-auto p-2">{filtered.map((item) => <button key={item.id} role="option" aria-selected="false" type="button" onClick={() => { item.onSelect?.(); onOpenChange(false); }} className="typ-body flex w-full flex-col rounded-sm px-3 py-2 text-left hover:bg-stone"><span>{item.label}</span>{item.description ? <span className="typ-caption">{item.description}</span> : null}</button>)}{!filtered.length ? <p className="typ-caption p-4">No matching commands.</p> : null}</div></DialogContent></Dialog>;
}

