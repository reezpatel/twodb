import * as React from "react";
import { ChevronRight, File, Folder, FolderOpen } from "lucide-react";
import { cn } from "../src/utils";

export interface FileTreeFolderProps {
  value: string;
  name: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  children?: React.ReactNode;
  className?: string;
  /** Optional action beside the row, such as a folder menu. Not nested in the tree button. */
  trailing?: React.ReactNode;
  draggable?: boolean;
  onDragStart?: React.DragEventHandler<HTMLDivElement>;
  onDragOver?: React.DragEventHandler<HTMLDivElement>;
  onDrop?: React.DragEventHandler<HTMLDivElement>;
  dropActive?: boolean;
  "data-drop-folder"?: string;
}
export interface FileTreeFileProps extends Pick<FileTreeFolderProps, "draggable" | "onDragStart" | "onDragOver" | "onDrop" | "dropActive"> {
  value: string;
  name: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  className?: string;
}
export interface FileTreeClassNames { tree?: string; item?: string; icon?: string; label?: string }
export interface FileTreeProps extends Omit<React.ComponentProps<"div">, "children" | "onSelect" | "defaultValue"> {
  children: React.ReactNode;
  value?: string | null;
  defaultValue?: string | null;
  onValueChange?: (value: string) => void;
  expandedIds?: string[];
  defaultExpandedIds?: string[];
  onExpandedChange?: (expandedIds: string[]) => void;
  ariaLabel?: string;
  indent?: number;
  classNames?: FileTreeClassNames;
}
interface Item { value: string; name: string; type: "file" | "folder"; children?: Item[]; icon?: React.ReactNode; disabled?: boolean; className?: string; trailing?: React.ReactNode; draggable?: boolean; onDragStart?: React.DragEventHandler<HTMLDivElement>; onDragOver?: React.DragEventHandler<HTMLDivElement>; onDrop?: React.DragEventHandler<HTMLDivElement>; dropActive?: boolean; "data-drop-folder"?: string }
interface Row { item: Item; depth: number; parentId: string | null; position: number; setSize: number }

/** Declarative nodes; they are read by FileTree and do not render on their own. */
export function FileTreeFolder(_props: FileTreeFolderProps) { return null; }
export function FileTreeFile(_props: FileTreeFileProps) { return null; }

function itemsFromChildren(children: React.ReactNode): Item[] {
  const items: Item[] = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    if (child.type === React.Fragment) {
      items.push(...itemsFromChildren((child.props as { children?: React.ReactNode }).children));
    } else if (child.type === FileTreeFolder) {
      const props = child.props as FileTreeFolderProps;
      items.push({ ...props, type: "folder", children: itemsFromChildren(props.children) });
    } else if (child.type === FileTreeFile) {
      items.push({ ...(child.props as FileTreeFileProps), type: "file" });
    }
  });
  return items;
}
function flatten(items: Item[], expanded: ReadonlySet<string>, depth = 0, parentId: string | null = null): Row[] {
  return items.flatMap((item, index) => {
    const row = { item, depth, parentId, position: index + 1, setSize: items.length };
    return item.type === "folder" && expanded.has(item.value) && item.children?.length ? [row, ...flatten(item.children, expanded, depth + 1, item.value)] : [row];
  });
}

/** A keyboard-navigable file hierarchy with controlled selection and expansion. */
export function FileTree({ children, value, defaultValue = null, onValueChange, expandedIds, defaultExpandedIds = [], onExpandedChange, ariaLabel = "Files", indent = 18, className, classNames, ...props }: FileTreeProps) {
  const [internalValue, setInternalValue] = React.useState(defaultValue);
  const [internalExpanded, setInternalExpanded] = React.useState(defaultExpandedIds);
  const [focusedId, setFocusedId] = React.useState<string | null>(value ?? defaultValue);
  const rowsRef = React.useRef(new Map<string, HTMLDivElement>());
  const dragged = React.useRef(false);
  const selected = value === undefined ? internalValue : value;
  const expandedIdsValue = expandedIds ?? internalExpanded;
  const expanded = React.useMemo(() => new Set(expandedIdsValue), [expandedIdsValue]);
  const items = React.useMemo(() => itemsFromChildren(children), [children]);
  const rows = React.useMemo(() => flatten(items, expanded), [items, expanded]);
  const focusedRow = focusedId && rows.some((row) => row.item.value === focusedId) ? focusedId : rows[0]?.item.value ?? null;
  const reduced = React.useSyncExternalStore(subscribeToReducedMotion, prefersReducedMotion, () => false);
  React.useEffect(() => { if (focusedId !== focusedRow) setFocusedId(focusedRow); }, [focusedId, focusedRow]);
  const focusRow = (id: string) => {
    setFocusedId(id);
    const row = rowsRef.current.get(id);
    if (row) row.focus();
    else requestAnimationFrame(() => rowsRef.current.get(id)?.focus());
  };
  const select = (item: Item) => {
    if (item.disabled) return;
    if (value === undefined) setInternalValue(item.value);
    onValueChange?.(item.value);
  };
  const toggle = (id: string) => {
    const next = new Set(expandedIdsValue);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    const values = [...next];
    if (expandedIds === undefined) setInternalExpanded(values);
    onExpandedChange?.(values);
  };
  const keyDown = (event: React.KeyboardEvent<HTMLDivElement>, row: Row) => {
    if (event.target !== event.currentTarget) return;
    const index = rows.findIndex((candidate) => candidate.item.value === row.item.value);
    const previous = rows[index - 1];
    const next = rows[index + 1];
    const folder = row.item.type === "folder";
    const open = expanded.has(row.item.value);
    if (event.key === "ArrowDown" && next) { event.preventDefault(); focusRow(next.item.value); }
    else if (event.key === "ArrowUp" && previous) { event.preventDefault(); focusRow(previous.item.value); }
    else if (event.key === "Home" && rows[0]) { event.preventDefault(); focusRow(rows[0].item.value); }
    else if (event.key === "End" && rows.length) { event.preventDefault(); focusRow(rows[rows.length - 1]!.item.value); }
    else if (event.key === "ArrowRight" && folder) {
      event.preventDefault();
      if (!open && !row.item.disabled) toggle(row.item.value);
      else if (next?.parentId === row.item.value) focusRow(next.item.value);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      if (folder && open && !row.item.disabled) toggle(row.item.value);
      else if (row.parentId) focusRow(row.parentId);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (row.item.disabled) return;
      select(row.item);
      if (folder) toggle(row.item.value);
    }
  };

  return <div role="tree" aria-label={ariaLabel} aria-multiselectable="false" data-slot="file-tree" className={cn("min-w-0", className, classNames?.tree)} {...props}>
    {rows.map((row) => {
      const folder = row.item.type === "folder";
      const open = folder && expanded.has(row.item.value);
      const selectedRow = selected === row.item.value;
      const extension = row.item.name.split(".").pop()?.toLowerCase() ?? "";
      const fileColor = row.item.disabled ? "text-stone-hatch" : extension === "tsx" || extension === "ts" ? "text-ion-deep" : extension === "css" ? "text-info" : extension === "json" ? "text-warning" : extension === "svg" || extension === "png" || extension === "jpg" ? "text-success" : extension === "md" ? "text-transmute" : "text-ink-muted";
      return <div key={row.item.value} ref={(node) => { if (node) rowsRef.current.set(row.item.value, node); else rowsRef.current.delete(row.item.value); }} data-tree-row={row.item.value} data-drop-active={row.item.dropActive || undefined} data-drop-folder={row.item["data-drop-folder"]} draggable={row.item.draggable} onDragStart={(event) => { dragged.current = true; row.item.onDragStart?.(event); }} onDragEnd={() => { dragged.current = false; }} onDragOver={row.item.onDragOver} onDrop={row.item.onDrop} role="treeitem" aria-label={row.item.name} aria-level={row.depth + 1} aria-posinset={row.position} aria-setsize={row.setSize} aria-selected={selectedRow} aria-expanded={folder && row.item.children?.length ? open : undefined} aria-disabled={row.item.disabled || undefined} tabIndex={focusedRow === row.item.value ? 0 : -1} onFocus={() => setFocusedId(row.item.value)} onKeyDown={(event) => keyDown(event, row)} onClick={(event) => { if (dragged.current) { dragged.current = false; return; } if (row.item.disabled || (event.target as HTMLElement).closest("[data-tree-action]")) return; select(row.item); if (folder) toggle(row.item.value); }} className={cn("group/file-tree-row relative cursor-pointer rounded-sm outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ion-deep aria-disabled:cursor-not-allowed aria-disabled:opacity-45", !reduced && "animate-in duration-200 fade-in-0 slide-in-from-top-1", row.item.dropActive && "bg-info/10")}>
        <span className={cn("group/file-tree relative flex h-7 w-full items-center gap-1 overflow-hidden rounded-sm pr-1 text-left transition-colors", selectedRow ? "bg-elevation-3 typ-body-bold" : "typ-body hover:bg-elevation-3/60", classNames?.item, row.item.className)} style={{ paddingLeft: 8 + row.depth * indent }}>
          {row.depth > 0 ? <span aria-hidden className={cn("absolute top-0 bottom-0 w-px origin-top bg-outline/70", !reduced && "animate-in duration-300")} style={{ left: 16 + (row.depth - 1) * indent }} /> : null}
          <span aria-hidden className={cn("relative z-10 grid size-3.5 shrink-0 place-items-center transition-transform duration-200 motion-reduce:transition-none", open && "rotate-90", !folder && "opacity-0", folder && !row.item.children?.length && "opacity-0")}><ChevronRight className="size-3.5" /></span>
          <span aria-hidden className={cn("relative z-10 grid size-3.5 shrink-0 place-items-center", folder ? "text-materials" : fileColor, classNames?.icon)}>{row.item.icon ?? (folder ? open ? <FolderOpen className="size-3.5" /> : <Folder className="size-3.5" /> : <File className="size-[11px]" />)}</span>
          <span className={cn("relative z-10 min-w-0 flex-1 truncate", classNames?.label)}>{row.item.name}</span>
        </span>
        {row.item.trailing ? <div data-tree-action className="absolute inset-y-0 right-0 z-20 flex items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover/file-tree-row:opacity-100">{row.item.trailing}</div> : null}
      </div>;
    })}
  </div>;
}

function prefersReducedMotion() { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; }
function subscribeToReducedMotion(onChange: () => void) {
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

