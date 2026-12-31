import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, IconButton } from "@twodb/blocks";
import { useToasts } from "@twodb/app-kit";
import { Archive, Copy, Download, FolderInput, Info, MoreHorizontal, Pencil, RefreshCw, Share2, Star, Trash2 } from "lucide-react";
import { useDrive, useActionError } from "../context.tsx";
import { useNodeActions } from "../hooks/actions.ts";
import type { NodeInfo } from "../api/twodrive.ts";

export interface MenuContext {
  selected: NodeInfo[];
  onPreview(node: NodeInfo): void;
  /** Small screens open on tap, so details have an explicit menu action. */
  onInspect?(node: NodeInfo): void;
  onChanged?(): void;
}

export function NodeMenu({ node, context, label = `Actions for ${node.name}` }: { node: NodeInfo; context: MenuContext; label?: string }) {
  const { drive, setDialog } = useDrive();
  const actions = useNodeActions();
  const problem = useActionError();
  const { toast } = useToasts();
  const currentDrive = drive(node.drive_id);
  const editable = !!currentDrive && !currentDrive.read_only && node.role !== "view";
  const trashed = !!node.trashed_at;
  const selection = context.selected.some((item) => item.id === node.id) ? context.selected : [node];
  const run = (work: Promise<unknown>, done: string) => void work.then(() => toast(done)).catch(problem);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><IconButton label={label} size="lg" onClick={(event) => event.stopPropagation()}><MoreHorizontal /></IconButton></DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(event) => event.stopPropagation()}>
        {context.onInspect ? <DropdownMenuItem onSelect={() => context.onInspect!(node)}><Info />Info</DropdownMenuItem> : null}
        {!trashed ? <>
          {node.kind === "file" ? <DropdownMenuItem onSelect={() => void actions.open(node).catch(problem)}>Preview</DropdownMenuItem> : null}
          {node.kind === "file" ? <DropdownMenuItem onSelect={() => run(actions.download(node), "Download started.")}><Download />Download</DropdownMenuItem> : null}
          <DropdownMenuItem onSelect={() => setDialog({ kind: "archive", nodes: selection })}><Archive />Download as ZIP</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => run(actions.star(node), node.starred ? "Removed from Starred." : "Added to Starred.")}><Star />{node.starred ? "Remove star" : "Add star"}</DropdownMenuItem>
          <DropdownMenuItem disabled={!editable} onSelect={() => setDialog({ kind: "share", node })}><Share2 />Share & links</DropdownMenuItem>
          {editable ? <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setDialog({ kind: "rename", node })}><Pencil />Rename</DropdownMenuItem>
            {node.kind === "file" ? <DropdownMenuItem onSelect={() => setDialog({ kind: "replace", node })}><RefreshCw />Replace content</DropdownMenuItem> : null}
            <DropdownMenuItem onSelect={() => setDialog({ kind: "transfer", nodes: selection, mode: "move" })}><FolderInput />Move</DropdownMenuItem>
          </> : null}
          <DropdownMenuItem disabled={currentDrive?.kind === "mount" && currentDrive.read_only} onSelect={() => setDialog({ kind: "transfer", nodes: selection, mode: "copy" })}><Copy />Make a copy</DropdownMenuItem>
          {editable ? <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => setDialog({ kind: "delete", nodes: selection, permanent: currentDrive?.kind === "mount", mounted: currentDrive?.kind === "mount" })}><Trash2 />{currentDrive?.kind === "mount" ? "Delete permanently" : "Move to trash"}</DropdownMenuItem>
          </> : null}
        </> : <>
          <DropdownMenuItem onSelect={() => setDialog({ kind: "restore", nodes: selection })}><FolderInput />Restore</DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => setDialog({ kind: "delete", nodes: selection, permanent: true, mounted: false })}><Trash2 />Delete permanently</DropdownMenuItem>
        </>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
