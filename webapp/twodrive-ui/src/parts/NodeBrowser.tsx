import type { SortDirection, SortKey } from "../domain.ts";
import { Badge, Button, Checkbox, FloatingToolbar, IconButton, Text, useLargeViewport } from "@twodb/blocks";
import { Star, UserPlus, LayoutGrid, List } from "lucide-react";
import { formatBytes, formatDate, daysLeft } from "../domain.ts";
import { useDrive, useActionError } from "../context.tsx";
import { useNodeActions } from "../hooks/actions.ts";
import { kindLabel, NodeIcon } from "./NodeIcon.tsx";
import { NodeMenu, type MenuContext } from "./NodeMenu.tsx";
import type { NodeInfo } from "../api/twodrive.ts";

export interface NodeBrowserProps {
  nodes: NodeInfo[];
  selected: Set<string>;
  onSelect(id: string, additive?: boolean): void;
  onSelectAll(): void;
  onOpen(node: NodeInfo): void;
  onInspect(node: NodeInfo): void;
  onPreview(node: NodeInfo): void;
  view: "grid" | "list";
  sort?: SortKey;
  direction?: SortDirection;
  onSort?(sort: SortKey): void;
  trash?: boolean;
  compact?: boolean;
}

export function NodeBrowser({ nodes, selected, onSelect, onSelectAll, onOpen, onInspect, onPreview, view, sort, direction, onSort, trash = false, compact = false }: NodeBrowserProps) {
  const large = useLargeViewport();
  // Small screens open with one tap; the per-entry menu offers Info instead.
  const inspect = (node: NodeInfo) => large ? onInspect(node) : onOpen(node);
  const all = nodes.length > 0 && nodes.every((node) => selected.has(node.id));
  const some = !all && nodes.some((node) => selected.has(node.id));
  const context: MenuContext = { selected: nodes.filter((node) => selected.has(node.id)), onPreview, onInspect: large ? undefined : onInspect };
  const keyboard = (event: React.KeyboardEvent, index: number) => {
    if (event.target !== event.currentTarget) return;
    let next: number | undefined;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") next = Math.min(nodes.length - 1, index + 1);
    if (event.key === "ArrowUp" || event.key === "ArrowLeft") next = Math.max(0, index - 1);
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = nodes.length - 1;
    if (next !== undefined) {
      event.preventDefault();
      const node = nodes[next];
      if (node) { document.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(node.id)}"]`)?.focus(); onSelect(node.id, event.shiftKey); }
    }
    if (event.key === " " && !event.ctrlKey && !event.metaKey) { event.preventDefault(); onSelect(nodes[index]!.id, true); }
    if (event.key === "Enter") { event.preventDefault(); onInspect(nodes[index]!); }
  };
  return (
    <div className={compact ? "td-browser td-browser-compact" : "td-browser"}>
      {nodes.length ? <div className="td-select-all"><Checkbox checked={all ? true : some ? "indeterminate" : false} onCheckedChange={onSelectAll} aria-label={all ? "Clear loaded selection" : "Select all loaded items"} /><Text type="caption">{all ? `${nodes.length} loaded items selected` : "Select all loaded items"}</Text></div> : null}
      {view === "list" ? (
        <div className="td-list-wrap">
          <table className="td-file-table" aria-label="Files and folders">
            <caption className="sr-only">Files and folders. Use arrow keys to move, Space to select and Enter to open.</caption>
            <thead><tr>
              <th scope="col" className="td-check-cell"><span className="sr-only">Select</span></th>
              <SortableHead label="Name" value="name" current={sort} direction={direction} onSort={onSort} />
              <SortableHead label="Size" value="size" current={sort} direction={direction} onSort={onSort} />
              <SortableHead label="Kind" value="kind" current={sort} direction={direction} onSort={onSort} />
              <SortableHead label={trash ? "Deleted" : "Modified"} value="updated" current={sort} direction={direction} onSort={onSort} />
              <th scope="col"><span className="sr-only">Actions</span></th>
            </tr></thead>
            <tbody>{nodes.map((node, index) => <tr key={node.id} data-node-id={node.id} tabIndex={index === 0 ? 0 : -1} aria-selected={selected.has(node.id)} aria-label={`${node.name}, ${kindLabel(node)}`} data-selected={selected.has(node.id) || undefined} onKeyDown={(event) => keyboard(event, index)} onClick={() => inspect(node)} onDoubleClick={() => onOpen(node)}>
              <td className="td-check-cell"><Checkbox onClick={(event) => event.stopPropagation()} checked={selected.has(node.id)} onCheckedChange={() => onSelect(node.id, true)} aria-label={`Select ${node.name}`} /></td>
              <td><div className="td-name-cell"><button className="td-node-open" onClick={() => inspect(node)} title={large ? `Inspect ${node.name}` : `Open ${node.name}`}><NodeIcon node={node} /><span data-mobile-meta={`${kindLabel(node)}${node.kind === "file" ? ` · ${formatBytes(node.size)}` : ""} · ${formatDate(node.trashed_at ?? node.updated_at)}`}>{node.name}</span></button><NodeBadges node={node} trash={trash} /><QuickStar node={node} /></div></td>
              <td className="td-muted-cell">{node.kind === "folder" ? "—" : formatBytes(node.size)}</td>
              <td className="td-muted-cell">{kindLabel(node)}</td>
              <td className="td-muted-cell">{formatDate(node.trashed_at ?? node.updated_at)}{trash && node.trashed_at ? <span className="td-retention"> · {daysLeft(node.trashed_at)}d left</span> : null}</td>
              <td className="td-action-cell"><NodeMenu node={node} context={context} /></td>
            </tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div className="td-file-grid" role="list" aria-label="Files and folders">{nodes.map((node, index) => <article key={node.id} data-node-id={node.id} role="listitem" aria-setsize={nodes.length} aria-posinset={index + 1} tabIndex={index === 0 ? 0 : -1} aria-selected={selected.has(node.id)} data-selected={selected.has(node.id) || undefined} className="td-file-card" onKeyDown={(event) => keyboard(event, index)} onClick={() => inspect(node)} onDoubleClick={() => onOpen(node)}>
          <div className="td-card-top"><Checkbox onClick={(event) => event.stopPropagation()} checked={selected.has(node.id)} onCheckedChange={() => onSelect(node.id, true)} aria-label={`Select ${node.name}`} /><div className="td-card-actions"><QuickStar node={node} /><NodeMenu node={node} context={context} /></div></div>
          <button className="td-card-open" onClick={() => inspect(node)} title={large ? `Inspect ${node.name}` : `Open ${node.name}`}><span className="td-file-illustration"><NodeIcon node={node} /></span><span className="td-card-name">{node.name}</span><span className="td-card-meta">{kindLabel(node)}{node.kind === "file" ? ` · ${formatBytes(node.size)}` : ""}</span></button>
          <div className="td-card-bottom"><span>{trash && node.trashed_at ? `${daysLeft(node.trashed_at)} days left` : formatDate(node.updated_at)}</span><NodeBadges node={node} trash={trash} /></div>
        </article>)}</div>
      )}
    </div>
  );
}

function SortableHead({ label, value, current, direction, onSort }: { label: string; value: SortKey; current?: SortKey; direction?: SortDirection; onSort?(sort: SortKey): void }) {
  return <th scope="col" aria-sort={current === value ? direction === "desc" ? "descending" : "ascending" : "none"}>{onSort ? <button className="td-sort" onClick={() => onSort(value)}>{label}<span aria-hidden>{current === value ? direction === "desc" ? " ↓" : " ↑" : ""}</span></button> : label}</th>;
}

export function ViewMode({ value, onChange }: { value: "grid" | "list"; onChange(view: "grid" | "list"): void }) {
  return <div className="flex items-center gap-1" role="group" aria-label="File view"><IconButton label="List view" variant={value === "list" ? "solid" : "ghost"} active={value === "list"} aria-pressed={value === "list"} onClick={() => onChange("list")}><List /></IconButton><IconButton label="Grid view" variant={value === "grid" ? "solid" : "ghost"} active={value === "grid"} aria-pressed={value === "grid"} onClick={() => onChange("grid")}><LayoutGrid /></IconButton></div>;
}

function QuickStar({ node }: { node: NodeInfo }) {
  const actions = useNodeActions();
  const problem = useActionError();
  if (node.trashed_at) return null;
  return <IconButton className="td-star" label={node.starred ? `Remove ${node.name} from Starred` : `Add ${node.name} to Starred`} size="md" active={node.starred} aria-pressed={node.starred} onClick={(event) => { event.stopPropagation(); void actions.star(node).catch(problem); }}><Star fill={node.starred ? "currentColor" : "none"} /></IconButton>;
}

function NodeBadges({ node, trash }: { node: NodeInfo; trash: boolean }) {
  if (trash) return null;
  return <>{node.shared ? <span className="typ-caption inline-flex shrink-0" role="img" aria-label="Shared" title="Shared"><UserPlus className="size-4" /></span> : null}{node.drive_name ? <Badge size="sm" width="short">{node.drive_name}</Badge> : null}</>;
}

export function SelectionBar({ nodes, selected, onClear }: { nodes: NodeInfo[]; selected: Set<string>; onClear(): void }) {
  const { setDialog, drive } = useDrive();
  const chosen = nodes.filter((node) => selected.has(node.id));
  if (!chosen.length) return null;
  const first = chosen[0]!;
  const allEditable = chosen.every((node) => node.role !== "view" && !drive(node.drive_id)?.read_only);
  const allMounts = chosen.every((node) => drive(node.drive_id)?.kind === "mount");
  const anyTrashed = chosen.some((node) => node.trashed_at !== null);
  return <FloatingToolbar label={`${chosen.length} items selected`} summary={`${chosen.length} selected`} placement="viewport">
    <Text type="body-bold">{chosen.length} selected</Text><Button variant="ghost" size="compact" onClick={onClear}>Clear</Button><span className="td-selection-spacer" />
    <Button variant="secondary" size="compact" onClick={() => setDialog({ kind: "archive", nodes: chosen })}>ZIP</Button>
    {chosen.length === 1 ? <Button variant="secondary" size="compact" disabled={!allEditable || anyTrashed} onClick={() => setDialog({ kind: "rename", node: first })}>Rename</Button> : null}
    <Button variant="secondary" size="compact" disabled={!allEditable || anyTrashed} onClick={() => setDialog({ kind: "transfer", nodes: chosen, mode: "move" })}>Move</Button>
    <Button variant="secondary" size="compact" disabled={anyTrashed} onClick={() => setDialog({ kind: "transfer", nodes: chosen, mode: "copy" })}>Copy</Button>
    <Button variant="secondary" size="compact" onClick={() => chosen.length === 1 && setDialog({ kind: "share", node: first })} disabled={chosen.length !== 1 || !allEditable || anyTrashed}>Share</Button>
    <Button variant="danger" size="compact" disabled={!allEditable} onClick={() => setDialog({ kind: "delete", nodes: chosen, permanent: anyTrashed || allMounts, mounted: allMounts })}>{allMounts ? "Delete permanently" : anyTrashed ? "Delete permanently" : "Move to trash"}</Button>
  </FloatingToolbar>;
}
