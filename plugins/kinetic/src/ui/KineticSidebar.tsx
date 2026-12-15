import { useMemo, useState, type DragEvent } from "react";
import { FilePlus2, Folder as FolderIcon, FolderOpen, FolderPlus, GitBranch, MoreHorizontal } from "lucide-react";
import {
  Sidebar,
  IconButton,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  useLargeViewport,
  type SidebarItem,
} from "@twodb/blocks";
import type { Folder, Workflow } from "./lib/kinetic-client";
import { useKinetic } from "./lib/kinetic-context";

const DRAG_TYPE = "application/x-kinetic-workflow";
const ROOT_DROP = "__root__";

/** Folders first (A→Z), then workflows (newest edit first), recursively. */
function buildTree(
  folders: Folder[],
  workflows: Workflow[],
  ctx: {
    expanded: Set<string>;
    toggle: (id: string, open: boolean) => void;
    activeId: string | null;
    dropTarget: string | null;
    setDropTarget: (id: string | null) => void;
    onDropWorkflow: (workflowId: string, folderId: string | null) => void;
    byId: Map<string, Workflow>;
    renamingId: string | null;
    endRename: () => void;
    newFolder: (parentId: string | null) => void;
    api: ReturnType<typeof useKinetic>;
  },
  parentId: string | null,
): SidebarItem[] {
  const { api } = ctx;
  const subfolders = folders.filter((f) => f.parentId === parentId).sort((a, b) => a.name.localeCompare(b.name));
  const folderItems: SidebarItem[] = subfolders.map((folder) => {
    const open = ctx.expanded.has(folder.id);
    const children = buildTree(folders, workflows, ctx, folder.id);
    return {
      id: `folder:${folder.id}`,
      label: folder.name,
      icon: open ? <FolderOpen /> : <FolderIcon />,
      expanded: open,
      onExpandedChange: (next) => ctx.toggle(folder.id, next),
      // An empty folder still needs a disclosure target so it can be opened to show its empty state.
      children: children.length ? children : [{ id: `empty:${folder.id}`, label: <span className="italic text-ink-muted/70">Empty</span>, disabled: true }],
      badge: workflows.filter((w) => w.folderId === folder.id).length || undefined,
      dropPosition: ctx.dropTarget === folder.id ? "inside" : undefined,
      onRename: (name) => void api.renameFolder(folder, name),
      autoEdit: ctx.renamingId === folder.id,
      onEditEnd: ctx.endRename,
      onDelete: () => void api.removeFolder(folder),
      actions: (
        <>
          <IconButton label={`New workflow in ${folder.name}`} size="sm" onClick={() => api.create(folder.id)}>
            <FilePlus2 />
          </IconButton>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label={`${folder.name} more`} size="sm">
                <MoreHorizontal />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onSelect={() => ctx.newFolder(folder.id)}>
                <FolderPlus /> New subfolder
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      ),
      rowProps: dropHandlers(ctx, folder.id),
    };
  });
  const workflowItems: SidebarItem[] = workflows
    .filter((w) => w.folderId === parentId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((workflow) => ({
      id: workflow.id,
      label: workflow.name,
      icon: <GitBranch />,
      active: ctx.activeId === workflow.id,
      onSelect: () => api.select(workflow),
      onRename: (name) => void api.renameWorkflow(workflow, name),
      onDelete: () => void api.remove(workflow),
      rowProps: {
        draggable: true,
        onDragStart: (e: DragEvent) => {
          e.dataTransfer.setData(DRAG_TYPE, workflow.id);
          e.dataTransfer.effectAllowed = "move";
        },
        onDragEnd: () => ctx.setDropTarget(null),
      },
    }));
  return [...folderItems, ...workflowItems];
}

function dropHandlers(ctx: { setDropTarget: (id: string | null) => void; onDropWorkflow: (workflowId: string, folderId: string | null) => void }, folderId: string | null) {
  const key = folderId ?? ROOT_DROP;
  return {
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      ctx.setDropTarget(key);
    },
    onDragLeave: () => ctx.setDropTarget(null),
    onDrop: (e: DragEvent) => {
      const id = e.dataTransfer.getData(DRAG_TYPE);
      ctx.setDropTarget(null);
      if (!id) return;
      e.preventDefault();
      e.stopPropagation();
      ctx.onDropWorkflow(id, folderId);
    },
  };
}

/** Kinetic's nav: one tab per Space, each a tree of folders and workflows (drag a workflow onto a folder to move it). */
export function KineticSidebar() {
  const api = useKinetic();
  const { spaces, folders, workflows, activeSpaceId, selected } = api;
  const large = useLargeViewport();
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);

  const spaceFolders = useMemo(() => folders.filter((f) => f.spaceId === activeSpaceId), [folders, activeSpaceId]);
  const spaceWorkflows = useMemo(() => workflows.filter((w) => w.spaceId === activeSpaceId), [workflows, activeSpaceId]);
  const byId = useMemo(() => new Map(workflows.map((w) => [w.id, w])), [workflows]);

  const toggle = (id: string, open: boolean) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });

  const newFolder = async (parentId: string | null) => {
    const folder = await api.createFolder(parentId);
    if (!folder) return;
    if (parentId) toggle(parentId, true);
    setRenamingId(folder.id);
  };

  const items = buildTree(
    spaceFolders,
    spaceWorkflows,
    {
      expanded,
      toggle,
      activeId: selected?.id ?? null,
      dropTarget,
      setDropTarget,
      byId,
      api,
      renamingId,
      endRename: () => setRenamingId(null),
      newFolder: (parentId) => void newFolder(parentId),
      onDropWorkflow: (workflowId, folderId) => {
        const workflow = byId.get(workflowId);
        if (workflow && workflow.folderId !== folderId) {
          void api.moveWorkflow(workflow, folderId);
          if (folderId) toggle(folderId, true);
        }
      },
    },
    null,
  );

  const rootDrop = dropHandlers({ setDropTarget, onDropWorkflow: (id, folderId) => {
    const workflow = byId.get(id);
    if (workflow && workflow.folderId !== folderId) void api.moveWorkflow(workflow, folderId);
  } }, null);

  return (
    <Sidebar
      title="Kinetic"
      mode={large ? "push" : "overlay"}
      open={large || mobileOpen}
      onOpenChange={setMobileOpen}
      actions={[
        { label: "New workflow", icon: <FilePlus2 className="size-3.5" />, onClick: () => void api.create(null), disabled: !activeSpaceId },
        { label: "New folder", icon: <FolderPlus className="size-3.5" />, onClick: () => void newFolder(null), disabled: !activeSpaceId },
      ]}
      tabs={spaces.map((space) => ({ value: space.id, label: space.name, title: space.name }))}
      activeTab={activeSpaceId ?? undefined}
      onTabChange={api.setActiveSpaceId}
      loading={api.loading}
      items={items}
      activeId={selected?.id ?? null}
      empty={<div className="px-2.5 py-1 text-xs text-ink-muted">No workflows in this space yet</div>}
      contentClassName={dropTarget === ROOT_DROP ? "rounded-sm bg-ion/10" : undefined}
      {...{ onDragOver: rootDrop.onDragOver, onDragLeave: rootDrop.onDragLeave, onDrop: rootDrop.onDrop }}
    />
  );
}
