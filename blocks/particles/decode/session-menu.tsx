import { Archive, Pencil, Trash2 } from "lucide-react";
import { DropdownMenuItem, DropdownMenuSeparator, Field, FormDialog, Input, Text } from "../../src";
import { useToast } from "../parts/toasts";
import { useMockSave } from "./show";
import { TagItems } from "./tags";
import type { Session } from "./types";

/** What can be done with a session: in its header, and in the list. */
export function SessionMenu({ of: s, onDialog }: { of: Session; onDialog: (dialog: "rename" | "delete") => void }) {
  const toast = useToast();
  return (
    <>
      <DropdownMenuItem onSelect={() => onDialog("rename")}>
        <Pencil /> Rename
      </DropdownMenuItem>
      {/* Only the list has them, and a sub-agent is not in it. */}
      {s.parent ? null : (
        <>
          <DropdownMenuSeparator />
          <TagItems of={s} />
          <DropdownMenuSeparator />
        </>
      )}
      {s.parent ? null : (
        <DropdownMenuItem onSelect={() => toast("This is a mock, nothing was changed.")}>
          <Archive /> {s.archived ? "Take out of the archive" : "Archive"}
        </DropdownMenuItem>
      )}
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" onSelect={() => onDialog("delete")}>
        <Trash2 /> Delete
      </DropdownMenuItem>
    </>
  );
}
export function SessionDialog({ of: s, dialog, onClose }: { of: Session; dialog: string | null; onClose: () => void }) {
  return dialog === "rename" ? <Rename of={s} onClose={onClose} /> : dialog === "delete" ? <Delete onClose={onClose} /> : null;
}

function Rename({ of: s, onClose }: { of: Session; onClose: () => void }) {
  const save = useMockSave(onClose);
  return (
    <FormDialog open onOpenChange={onClose} title="Rename the session" submitLabel="Rename" busy={save.busy} onSubmit={save.run}>
      <Field label="Name">
        <Input defaultValue={s.title} autoFocus />
      </Field>
    </FormDialog>
  );
}
function Delete({ onClose }: { onClose: () => void }) {
  const save = useMockSave(onClose);
  return (
    <FormDialog open onOpenChange={onClose} title="Delete this session?" submitLabel="Delete" submitVariant="danger" busy={save.busy} onSubmit={save.run}>
      <Text variant="muted">The conversation, its notes, jobs and sub-agents are deleted. The files in the folder stay as they are. This cannot be undone.</Text>
    </FormDialog>
  );
}
