import { Button, Input } from "@twodb/blocks";
import { ChevronRight, Folder, FolderOpen, FolderPlus, Inbox, Layers, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import type { BookmarkFolderDto } from "../../lib/twopin-client.js";
import type { BookmarkSelection } from "../hooks/useBookmarks.js";
import { useFolderDnd } from "../hooks/useFolderDnd.js";

interface FolderListProps {
  folders: BookmarkFolderDto[];
  loading: boolean;
  selection: BookmarkSelection;
  totalCount: number;
  onSelect: (sel: BookmarkSelection) => void;
  onCreateFolder: (name: string, parentId?: string | null) => Promise<unknown>;
  onRenameFolder: (id: string, name: string) => Promise<unknown>;
  onMoveFolder: (id: string, parentId: string | null, position: number) => Promise<unknown>;
  onDeleteFolder: (id: string) => Promise<unknown>;
}

interface FolderNode {
  folder: BookmarkFolderDto;
  depth: number;
  children: FolderNode[];
}

/** Builds a nested tree (parentId links) ordered by position. Orphans render at root. */
function buildTree(folders: BookmarkFolderDto[]): FolderNode[] {
  const byParent = new Map<string | null, BookmarkFolderDto[]>();
  for (const f of folders) {
    const key = f.parentId && folders.some((p) => p.id === f.parentId) ? f.parentId : null;
    byParent.set(key, [...(byParent.get(key) ?? []), f]);
  }
  const sort = (list: BookmarkFolderDto[]) => [...list].sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt));
  const build = (parentId: string | null, depth: number): FolderNode[] =>
    sort(byParent.get(parentId) ?? []).map((f) => ({ folder: f, depth, children: build(f.id, depth + 1) }));
  return build(null, 0);
}

/** Matches the main sidenav's NavItem row styling (rounded-[8px], 13px, hover/active). */
function rowClass(active: boolean, extra = ""): string {
  return `group flex w-full items-center justify-between gap-2 rounded-[8px] py-[7px] pr-2 text-left outline-none transition-colors ${
    active ? "bg-stone text-ink" : "text-muted-foreground hover:bg-paper-grid hover:text-ink"
  } ${extra}`;
}

/** Bookmark sidebar: All / Unfiled + a collapsible, drag-to-reorder/nest folder tree. */
export function FolderList(props: FolderListProps) {
  const [adding, setAdding] = useState(false);
  const [addingParentId, setAddingParentId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const tree = buildTree(props.folders);
  const dnd = useFolderDnd(props.folders, props.onMoveFolder);

  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      await props.onCreateFolder(trimmed, addingParentId);
      setName("");
      setAdding(false);
      setAddingParentId(null);
    } finally {
      setBusy(false);
    }
  };

  const startAdding = (parentId: string | null) => {
    setName("");
    setAddingParentId(parentId);
    setAdding(true);
  };

  const addForm = (
    <form
      className="flex gap-1 px-1 py-1"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder={addingParentId ? "Subfolder name" : "Folder name"}
        disabled={busy}
        onKeyDown={(e) => e.key === "Escape" && setAdding(false)}
      />
      <Button type="submit" size="sm" disabled={!name.trim() || busy}>
        Add
      </Button>
    </form>
  );

  return (
    <aside className="flex w-60 shrink-0 flex-col overflow-y-auto border-r border-outline/50 bg-card/50 p-3">
      <div className="mb-2 flex items-center justify-between pr-1">
        <span className="px-2.5 font-sans text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/50">Folders</span>
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-2"
          onClick={() => (adding && !addingParentId ? setAdding(false) : startAdding(null))}
          aria-label="New folder"
        >
          <Plus className="size-3.5" />
        </Button>
      </div>

      {adding && !addingParentId && addForm}

      <div className="flex flex-col gap-0.5">
        <button className={rowClass(props.selection === "all")} style={{ paddingLeft: 10 }} onClick={() => props.onSelect("all")}>
          <span className="flex min-w-0 items-center gap-2.5">
            <Layers className="size-4 shrink-0 text-muted-foreground/80" strokeWidth={1.5} />
            <span className="truncate text-[13px] font-light leading-none">All</span>
          </span>
          <span className="text-[11px] text-muted-foreground">{props.totalCount}</span>
        </button>
        <button className={rowClass(props.selection === "unfiled")} style={{ paddingLeft: 10 }} onClick={() => props.onSelect("unfiled")}>
          <span className="flex min-w-0 items-center gap-2.5">
            <Inbox className="size-4 shrink-0 text-muted-foreground/80" strokeWidth={1.5} />
            <span className="truncate text-[13px] font-light leading-none">Unfiled</span>
          </span>
        </button>

        {tree.map((node) => (
          <FolderNodeRow
            key={node.folder.id}
            node={node}
            selection={props.selection}
            onSelect={props.onSelect}
            onRename={props.onRenameFolder}
            onDelete={props.onDeleteFolder}
            onAddSubfolder={startAdding}
            addingParentId={adding && addingParentId ? addingParentId : null}
            addForm={addForm}
            dnd={dnd}
          />
        ))}
      </div>

      {!props.loading && props.folders.length === 0 && <p className="px-2.5 py-2 text-[13px] text-muted-foreground">No folders yet — click + to create one.</p>}
    </aside>
  );
}

function FolderNodeRow({
  node,
  selection,
  onSelect,
  onRename,
  onDelete,
  onAddSubfolder,
  addingParentId,
  addForm,
  dnd,
}: {
  node: FolderNode;
  selection: BookmarkSelection;
  onSelect: (sel: BookmarkSelection) => void;
  onRename: (id: string, name: string) => Promise<unknown>;
  onDelete: (id: string) => Promise<unknown>;
  onAddSubfolder: (parentId: string | null) => void;
  addingParentId: string | null;
  addForm: React.ReactNode;
  dnd: ReturnType<typeof useFolderDnd>;
}) {
  const { folder, depth, children } = node;
  const [editing, setEditing] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [name, setName] = useState(folder.name);
  const active = selection === folder.id;
  const Icon = active ? FolderOpen : Folder;
  const hasChildren = children.length > 0;
  const dropState = dnd.stateFor(folder.id); // "before" | "inside" | "after" | null

  if (editing) {
    return (
      <form
        className="flex gap-1 px-1 py-1"
        style={{ paddingLeft: 10 + depth * 16 }}
        onSubmit={(e) => {
          e.preventDefault();
          const trimmed = name.trim();
          if (trimmed && trimmed !== folder.name) void onRename(folder.id, trimmed);
          setEditing(false);
        }}
      >
        <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setEditing(false)} />
      </form>
    );
  }

  return (
    <div className="flex flex-col">
      {/* drop indicator lines */}
      {dropState === "before" && <DropLine depth={depth} />}
      <div
        className={rowClass(active, dropState === "inside" ? "ring-1 ring-ion-deep bg-stone/60" : "")}
        style={{ paddingLeft: 10 + depth * 16 }}
        {...dnd.bind(folder)}
      >
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
          onClick={() => onSelect(folder.id)}
          onDoubleClick={() => setEditing(true)}
        >
          {hasChildren ? (
            <ChevronRight
              className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${collapsed ? "" : "rotate-90"}`}
              strokeWidth={2}
              onClick={(e) => {
                e.stopPropagation();
                setCollapsed((c) => !c);
              }}
            />
          ) : (
            <span className="size-3.5 shrink-0" />
          )}
          <Icon className="size-4 shrink-0 text-muted-foreground/80" strokeWidth={1.5} />
          <span className={`truncate text-[13px] leading-none ${active ? "font-normal text-ink" : "font-light"}`}>{folder.name}</span>
        </button>
        <span className="flex shrink-0 items-center gap-0.5">
          <span className="text-[11px] text-muted-foreground group-hover:hidden">{folder.bookmarkCount || ""}</span>
          <span className="hidden items-center gap-0.5 group-hover:flex">
            <IconBtn label={`New subfolder in ${folder.name}`} onClick={() => onAddSubfolder(folder.id)}>
              <FolderPlus className="size-3.5" />
            </IconBtn>
            <IconBtn
              label={`Rename ${folder.name}`}
              onClick={() => {
                setName(folder.name);
                setEditing(true);
              }}
            >
              <Pencil className="size-3.5" />
            </IconBtn>
            <IconBtn
              label={`Delete ${folder.name}`}
              danger
              onClick={() => {
                if (window.confirm(`Delete folder "${folder.name}" and all its contents?`)) void onDelete(folder.id);
              }}
            >
              <Trash2 className="size-3.5" />
            </IconBtn>
          </span>
        </span>
      </div>
      {addingParentId === folder.id && <div style={{ paddingLeft: 10 + (depth + 1) * 16 }}>{addForm}</div>}
      {!collapsed && children.length > 0 && (
        <div className="relative">
          <span aria-hidden className="absolute bottom-0 top-0 border-l border-ink/5" style={{ left: 10 + depth * 16 + 6 }} />
          {children.map((child) => (
            <FolderNodeRow
              key={child.folder.id}
              node={child}
              selection={selection}
              onSelect={onSelect}
              onRename={onRename}
              onDelete={onDelete}
              onAddSubfolder={onAddSubfolder}
              addingParentId={addingParentId}
              addForm={addForm}
              dnd={dnd}
            />
          ))}
        </div>
      )}
      {dropState === "after" && <DropLine depth={depth} />}
    </div>
  );
}

function DropLine({ depth }: { depth: number }) {
  return <div className="mx-1 h-0.5 rounded-full bg-ion-deep" style={{ marginLeft: 10 + depth * 16 }} />;
}

function IconBtn({ label, onClick, danger, children }: { label: string; onClick: () => void; danger?: boolean; children: React.ReactNode }) {
  return (
    <span
      role="button"
      aria-label={label}
      title={label}
      className={`flex size-5 items-center justify-center rounded-[5px] transition-colors ${danger ? "text-muted-foreground hover:text-destructive" : "text-muted-foreground hover:text-ink"}`}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      {children}
    </span>
  );
}
