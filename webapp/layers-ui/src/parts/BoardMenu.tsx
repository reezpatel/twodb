import { AskDialog, newId, TextDialog, useToasts } from "@twodb/app-kit";
import { CheckRow, CheckRows, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, FormDialog, IconButton } from "@twodb/blocks";
import { messageOf } from "@twodb/app-kit";
import { Archive, ArchiveRestore, Boxes, Download, Ellipsis, Link, Pencil, Share2, Trash2 } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import type { BoardInfo } from "../api/layers.ts";
import { ShareDialog } from "../board/ShareDialog.tsx";
import { useLayers } from "./context.tsx";
import { useAction, useHost, useQuickAction } from "./data.ts";

/** Everything that can be done with a board as a whole. */
export function BoardMenu({ board, onGone, onExport, size }: { board: BoardInfo; onGone?: () => void; onExport?: () => void; size?: "md" | "lg" }) {
  const host = useHost();
  const { spaces } = useLayers();
  const { toast } = useToasts();
  const [open, setOpen] = useState<"name" | "spaces" | "share" | "delete">();
  const archive = useQuickAction((archived: boolean) => host.call("layers.board.change", { id: board.id, archived }), ["start", "found", "board"], board.archived ? "It is back." : "It is in the archive now.");
  const close = () => setOpen(undefined);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label={`More about ${board.name}`} size={size}>
            <Ellipsis />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => void navigator.clipboard.writeText(host.addressOf(`b/${board.id}`)).then(() => toast("The link was copied."), () => toast("The browser does not allow copying.", { tone: "error" }))}>
            <Link /> Copy link for members
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setOpen("share")}>
            <Share2 /> Share with a link
          </DropdownMenuItem>
          {onExport ? (
            <DropdownMenuItem onSelect={onExport}>
              <Download /> Export
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={() => setOpen("name")}>
            <Pencil /> Rename
          </DropdownMenuItem>
          {spaces.length > 1 ? (
            <DropdownMenuItem onSelect={() => setOpen("spaces")}>
              <Boxes /> Spaces
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => archive.run(!board.archived)}>
            {board.archived ? <ArchiveRestore /> : <Archive />} {board.archived ? "Take out of the archive" : "Archive"}
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => setOpen("delete")}>
            <Trash2 /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {open === "name" ? <TextDialog title="Rename the board" label="Name" submit="Rename" start={board.name} areas={["start", "found", "board"]} run={(name) => host.call("layers.board.change", { id: board.id, name })} onClose={close} /> : null}
      {open === "share" ? <ShareDialog board={board} onClose={close} /> : null}
      {open === "spaces" ? <SpacesDialog board={board} onClose={close} /> : null}
      {open === "delete" ? (
        <AskDialog title={`Delete \u201c${board.name}\u201d?`} submit="Delete" areas={["start", "found"]} run={() => host.call("layers.board.delete", { id: board.id })} leave={onGone} done="The board was deleted." onClose={close}>
          All its diagrams, texts and comments are gone for good. To only put it away, archive it.
        </AskDialog>
      ) : null}
    </>
  );
}
function SpacesDialog({ board, onClose }: { board: BoardInfo; onClose: () => void }) {
  const host = useHost();
  const { spaces } = useLayers();
  const [on, setOn] = useState(board.spaces);
  const save = useAction(() => host.call("layers.board.change", { id: board.id, spaces: on }), ["start", "found", "board"]);
  return (
    <FormDialog open onOpenChange={onClose} title="Spaces" description="The board is listed in all of them." submitLabel="Save" submitDisabled={!on.length} busy={save.isPending} error={save.error && messageOf(save.error)} onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}>
      <CheckRows label="Spaces">
        {spaces.map((s) => (
          <CheckRow key={s.id} label={s.name} done={on.includes(s.id)} onDone={(yes) => setOn(yes ? [...on, s.id] : on.filter((x) => x !== s.id))} whole>
            {s.name}
          </CheckRow>
        ))}
      </CheckRows>
    </FormDialog>
  );
}

export function NewBoard({ onClose }: { onClose: () => void }) {
  const host = useHost();
  const navigate = useNavigate();
  // The same if it has to be sent again.
  const [id] = useState(() => newId<"Board">());
  return (
    <TextDialog
      title="New board"
      label="Name"
      submit="Create"
      areas={["start"]}
      run={async (name) => {
        await host.call("layers.board.create", { id, name });
        void navigate(`/b/${id}`);
      }}
      onClose={onClose}
    />
  );
}
