import { ChevronRight, Folder, FolderOpen, FolderPlus, Inbox, Layers, Pencil, Plus, Trash2 } from "lucide-react";
import * as React from "react";
import { Button } from "../design-elements/atoms/button/button";
import { IconButton } from "../ui/icon-button/icon-button";
import { Input } from "../design-elements/atoms/input/input";
import { Sidebar, SidebarRow } from "../compounds/sidebar";
import { cn } from "../../lib/utils";

export interface FolderTreeNode {
  id: string;
  name: string;
  count?: number;
  children: FolderTreeNode[];
}

export type FolderSelection = "all" | "unfiled" | (string & {});
export type DropZone = "before" | "inside" | "after";

export interface FolderTreeDnd {
  /** Spread on a row wrapper: draggable + drag handlers. */
  bind: (id: string) => Omit<React.HTMLAttributes<HTMLDivElement>, "onClick" | "onDoubleClick">;
  stateFor: (id: string) => DropZone | null;
}

export interface FolderTreePanelProps {
  tree: FolderTreeNode[];
  selection: FolderSelection;
  totalCount: number;
  loading?: boolean;
  onSelect: (sel: FolderSelection) => void;
  onCreate: (name: string, parentId: string | null) => Promise<unknown>;
  onRename: (id: string, name: string) => Promise<unknown>;
  onDelete: (id: string, name: string) => void;
  dnd?: FolderTreeDnd;
}

function NameForm({
  value,
  onChange,
  onSubmit,
  onCancel,
  placeholder,
  busy,
  depth,
  submitLabel,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  placeholder: string;
  busy?: boolean;
  depth: number;
  submitLabel?: string;
}) {
  return (
    <form
      className="flex gap-1 py-1 pr-1"
      style={{ paddingLeft: 10 + depth * 16 }}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <Input
        autoFocus
        size="sm"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        disabled={busy}
        onKeyDown={(e) => e.key === "Escape" && onCancel()}
      />
      {submitLabel ? (
        <Button type="submit" size="sm" disabled={!value.trim() || busy}>
          {submitLabel}
        </Button>
      ) : null}
    </form>
  );
}

function Node({
  node,
  depth,
  p,
  adding,
  startAdding,
  addForm,
}: {
  node: FolderTreeNode;
  depth: number;
  p: FolderTreePanelProps;
  adding: string | null;
  startAdding: (parent: string | null) => void;
  addForm: React.ReactNode;
}) {
  const [editing, setEditing] = React.useState(false);
  const [collapsed, setCollapsed] = React.useState(false);
  const [name, setName] = React.useState(node.name);
  const active = p.selection === node.id;
  const drop = p.dnd?.stateFor(node.id) ?? null;
  const Icon = active ? FolderOpen : Folder;

  if (editing)
    return (
      <NameForm
        depth={depth}
        value={name}
        onChange={setName}
        placeholder="Folder name"
        onCancel={() => setEditing(false)}
        onSubmit={() => {
          const t = name.trim();
          if (t && t !== node.name) void p.onRename(node.id, t);
          setEditing(false);
        }}
      />
    );

  return (
    <div className="flex flex-col">
      {drop === "before" ? <DropLine depth={depth} /> : null}
      <SidebarRow
        label={node.name}
        icon={<Icon strokeWidth={1.5} />}
        active={active}
        depth={depth}
        drop={drop === "inside" ? "inside" : "none"}
        badge={node.count || undefined}
        onSelect={() => p.onSelect(node.id)}
        onDoubleClick={() => setEditing(true)}
        leading={
          node.children.length > 0 ? (
            <ChevronRight
              className={cn("size-3.5 shrink-0 text-ink-muted transition-transform", !collapsed && "rotate-90")}
              onClick={(e) => {
                e.stopPropagation();
                setCollapsed((c) => !c);
              }}
            />
          ) : (
            <span className="size-3.5 shrink-0" />
          )
        }
        actions={
          <>
            <IconButton label={`New subfolder in ${node.name}`} size="sm" onClick={() => startAdding(node.id)}>
              <FolderPlus />
            </IconButton>
            <IconButton
              label={`Rename ${node.name}`}
              size="sm"
              onClick={() => {
                setName(node.name);
                setEditing(true);
              }}
            >
              <Pencil />
            </IconButton>
            <IconButton label={`Delete ${node.name}`} size="sm" variant="danger" onClick={() => p.onDelete(node.id, node.name)}>
              <Trash2 />
            </IconButton>
          </>
        }
        rowProps={p.dnd?.bind(node.id)}
      />
      {adding === node.id ? <div>{addForm}</div> : null}
      {!collapsed && node.children.length > 0
        ? node.children.map((c) => <Node key={c.id} node={c} depth={depth + 1} p={p} adding={adding} startAdding={startAdding} addForm={addForm} />)
        : null}
      {drop === "after" ? <DropLine depth={depth} /> : null}
    </div>
  );
}

function DropLine({ depth }: { depth: number }) {
  return <div className="mx-1 h-0.5 rounded-full bg-ion-deep" style={{ marginLeft: 10 + depth * 16 }} />;
}

/** Bookmark folder rail: All / Unfiled + a collapsible, renamable, optionally draggable folder tree. */
function FolderTreePanel(p: FolderTreePanelProps) {
  const [adding, setAdding] = React.useState<string | null | undefined>(undefined);
  const [name, setName] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const startAdding = (parent: string | null) => {
    setName("");
    setAdding(parent);
  };
  const submit = async () => {
    const t = name.trim();
    if (!t || busy) return;
    setBusy(true);
    try {
      await p.onCreate(t, adding ?? null);
      setName("");
      setAdding(undefined);
    } finally {
      setBusy(false);
    }
  };
  const addForm = (depth: number) => (
    <NameForm
      depth={depth}
      value={name}
      onChange={setName}
      placeholder={adding ? "Subfolder name" : "Folder name"}
      busy={busy}
      submitLabel="Add"
      onSubmit={() => void submit()}
      onCancel={() => setAdding(undefined)}
    />
  );
  return (
    <Sidebar title="Folders" actions={[{ label: "New folder", icon: <Plus />, onClick: () => (adding === null ? setAdding(undefined) : startAdding(null)) }]}>
      {adding === null ? addForm(0) : null}
      <div className="flex flex-col gap-0.5">
        <SidebarRow label="All" icon={<Layers strokeWidth={1.5} />} active={p.selection === "all"} badge={p.totalCount} onSelect={() => p.onSelect("all")} />
        <SidebarRow label="Unfiled" icon={<Inbox strokeWidth={1.5} />} active={p.selection === "unfiled"} onSelect={() => p.onSelect("unfiled")} />
        {p.tree.map((n) => (
          <Node key={n.id} node={n} depth={0} p={p} adding={adding ?? null} startAdding={startAdding} addForm={addForm(1)} />
        ))}
      </div>
      {!p.loading && p.tree.length === 0 ? <p className="px-2.5 py-2 text-[13px] text-ink-muted">No folders yet — click + to create one.</p> : null}
    </Sidebar>
  );
}

export { FolderTreePanel };
