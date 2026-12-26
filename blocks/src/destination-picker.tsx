import * as React from "react";
import { ChevronLeft, Folder, FolderOpen, Home, LoaderCircle } from "lucide-react";
import { Button } from "./button.tsx";
import { IconButton } from "./icon-button.tsx";
import { Text } from "./text.tsx";
import { cn } from "./utils.ts";

export interface DestinationFolder { id: string; name: string; disabled?: boolean }
export interface DestinationLevel { id: string | null; name: string }
export interface DestinationPickerProps {
  rootLabel: string;
  folders: DestinationFolder[];
  path: DestinationLevel[];
  selected: string | null;
  onOpen(id: string | null): void;
  onSelect(id: string | null): void;
  loading?: boolean;
  emptyLabel?: string;
  loadMore?: () => void;
  loadingMore?: boolean;
  label?: string;
}

/** Controlled, keyboard-navigable destination folders. Data and authorization stay with the caller. */
export function DestinationPicker({ rootLabel, folders, path, selected, onOpen, onSelect, loading = false, emptyLabel = "No folders here yet", loadMore, loadingMore = false, label = "Destination folders" }: DestinationPickerProps) {
  const parent = path.length > 1 ? path[path.length - 2] : null;
  const keyboard = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft" && parent) { event.preventDefault(); onOpen(parent.id); }
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-destination-folder]"));
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "ArrowDown" ? Math.min(buttons.length - 1, index + 1) : event.key === "ArrowUp" ? Math.max(0, index - 1) : undefined;
    if (next !== undefined) { event.preventDefault(); buttons[next]?.focus(); }
  };
  return <section aria-label={label} className="overflow-hidden rounded-lg border border-outline bg-card" onKeyDown={keyboard}>
    <header className="flex min-h-12 items-center gap-1 border-b border-outline px-2 py-1.5">
      <IconButton label="Parent folder" variant="ghost" size="md" disabled={!parent || loading} onClick={() => parent && onOpen(parent.id)}><ChevronLeft /></IconButton>
      <nav aria-label="Destination path" className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto text-sm text-ink-muted">
        {path.map((part, index) => <React.Fragment key={part.id ?? "root"}>{index ? <span aria-hidden>/</span> : null}<Button variant="ghost" size="compact" disabled={loading} onClick={() => onOpen(part.id)} className="max-w-40 truncate">{index === 0 ? <Home /> : null}{part.name}</Button></React.Fragment>)}
      </nav>
    </header>
    <div className="max-h-64 min-h-28 overflow-y-auto p-1.5" aria-busy={loading}>
      <Button variant={selected === path.at(-1)?.id ? "secondary" : "ghost"} size="sm" width="full" className="mb-1 justify-start" onClick={() => onSelect(path.at(-1)?.id ?? null)}><FolderOpen />Use {path.at(-1)?.name ?? rootLabel}</Button>
      {loading ? <div className="flex min-h-24 items-center justify-center gap-2 text-sm text-ink-muted" role="status"><LoaderCircle className="animate-spin motion-reduce:animate-none" />Loading folders…</div> : folders.length ? <ul className="grid gap-0.5">{folders.map((folder) => <li key={folder.id} className="group flex items-center gap-1"><button data-destination-folder type="button" disabled={folder.disabled} onClick={() => onOpen(folder.id)} className={cn("flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left text-sm text-ink outline-none hover:bg-elevation-2 focus-visible:outline-2 focus-visible:outline-ion-deep disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-ink-muted")}><Folder /><span className="min-w-0 flex-1 truncate">{folder.name}</span></button><Button variant={selected === folder.id ? "secondary" : "quiet"} size="compact" disabled={folder.disabled} aria-pressed={selected === folder.id} onClick={() => onSelect(folder.id)}>Select</Button></li>)}</ul> : <Text variant="caption" className="flex min-h-24 items-center justify-center px-3 text-center">{emptyLabel}</Text>}
    </div>
    {loadMore ? <footer className="border-t border-outline p-1.5"><Button variant="ghost" size="sm" width="full" loading={loadingMore} onClick={loadMore}>Load more folders</Button></footer> : null}
  </section>;
}
