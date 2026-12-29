import { ArrowDown, ArrowUp, ExternalLink, FileText, Globe, GripVertical } from "lucide-react";
import * as React from "react";
import { Badge } from "../badge";
import { Button } from "../button";
import { Checkbox, type CheckboxProps } from "../checkbox";
import { Text } from "../text";
import { cn } from "../utils";

export interface KeeperLinkTag { id: string; label: string }
export interface KeeperLinkRowProps {
  title: string;
  url?: string;
  note?: string;
  kind?: "link" | "note";
  tags?: KeeperLinkTag[];
  badges?: React.ReactNode;
  faviconUrl?: string;
  selected?: boolean;
  /** Optional bulk selection, inside this row rather than an invalid wrapper list item. */
  selection?: { label: string; checked: CheckboxProps["checked"]; onCheckedChange: CheckboxProps["onCheckedChange"] };
  busy?: boolean;
  position?: number;
  count?: number;
  onOpen: () => void;
  onExternal?: () => void;
  onMove?: (direction: -1 | 1) => void;
  draggable?: boolean;
  onDragStart?: (event: React.DragEvent<HTMLLIElement>) => void;
  onDragOver?: (event: React.DragEvent<HTMLLIElement>) => void;
  onDrop?: (event: React.DragEvent<HTMLLIElement>) => void;
}

/** Ordered bookmark/pin row with equivalent pointer and keyboard ordering controls. */
export function KeeperLinkRow({ title, url, note, kind = "link", tags = [], badges, faviconUrl, selected, selection, busy, position, count, onOpen, onExternal, onMove, draggable, onDragStart, onDragOver, onDrop }: KeeperLinkRowProps) {
  const [imageFailed, setImageFailed] = React.useState(false);
  React.useEffect(() => setImageFailed(false), [faviconUrl]);
  return (
    <li
      data-slot="keeper-link-row"
      data-selected={selected || undefined}
      draggable={draggable && !busy}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      aria-busy={busy || undefined}
      className={cn(
        "group relative flex min-w-0 items-start gap-2 rounded-[10px] border border-transparent bg-card px-2 py-3 transition-colors focus-within:border-ion-deep sm:gap-3 sm:px-3",
        selected ? "border-ion-deep bg-info/[0.06]" : "hover:border-outline hover:bg-elevation-3",
        busy && "opacity-60",
      )}
    >
      {selection ? <label className="typ-body mt-1 flex size-9 shrink-0 items-center justify-center"><Checkbox aria-label={selection.label} checked={selection.checked} onCheckedChange={selection.onCheckedChange} /></label> : null}
      {onMove ? (
        <span aria-hidden className="mt-1 hidden typ-hint opacity-50 sm:block [&_svg]:size-4"><GripVertical /></span>
      ) : null}
      <span className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md border border-outline bg-paper typ-hint [&_svg]:size-4">
        {faviconUrl && !imageFailed ? <img src={faviconUrl} alt="" className="size-5 object-contain" onError={() => setImageFailed(true)} /> : kind === "note" ? <FileText /> : <Globe />}
      </span>
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <button
            type="button"
            onClick={onOpen}
            className="typ-base min-w-0 rounded-sm text-left leading-6 outline-none hover:underline focus-visible:outline-2 focus-visible:outline-ion-deep focus-visible:outline-offset-2"
          >
            {title}
          </button>
          {badges}
        </div>
        {url ? <Text as="div" variant="hint" className="mt-0.5 truncate" title={url}>{url}</Text> : null}
        {note ? <Text as="div" variant="caption" className="mt-1 line-clamp-2 leading-5">{note}</Text> : null}
        {tags.length ? (
          <ul aria-label="Tags" className="mt-2 flex flex-wrap gap-1.5">
            {tags.map((tag) => <li key={tag.id}><Badge size="sm" shape="pill">{tag.label}</Badge></li>)}
          </ul>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {onMove ? (
          <div className="flex flex-col sm:flex-row">
            <Button variant="quiet" size="iconSm" className="size-11 sm:size-9" disabled={busy || position === 0} aria-label={`Move ${title} earlier`} onClick={() => onMove(-1)}><ArrowUp /></Button>
            <Button variant="quiet" size="iconSm" className="size-11 sm:size-9" disabled={busy || position === (count ?? 0) - 1} aria-label={`Move ${title} later`} onClick={() => onMove(1)}><ArrowDown /></Button>
          </div>
        ) : null}
        {url && onExternal ? <Button variant="quiet" size="iconLg" aria-label={`Open ${title} in a new tab`} title="Open link" onClick={onExternal}><ExternalLink /></Button> : null}
      </div>
    </li>
  );
}
