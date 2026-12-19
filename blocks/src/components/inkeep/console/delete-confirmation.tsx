import { Alert } from "../../design-elements/atoms/alert/alert";
import { FormDialog } from "../../ui/form-dialog/form-dialog";

export type InkeepConsoleDeleteTarget =
  { kind: "pin"; id: string; name: string } | { kind: "bookmark"; id: string; name: string } | { kind: "folder"; id: string; name: string };

export interface InkeepConsoleDeleteConfirmationProps {
  target: InkeepConsoleDeleteTarget | null;
  busy?: boolean;
  error?: string | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: (target: InkeepConsoleDeleteTarget) => void;
}

/** Shared non-native destructive confirmation; production decides how to perform the delete. */
function InkeepConsoleDeleteConfirmation({ target, busy, error, onOpenChange, onConfirm }: InkeepConsoleDeleteConfirmationProps) {
  const folder = target?.kind === "folder";
  return (
    <FormDialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!busy) onOpenChange(open);
      }}
      title={folder ? "Delete folder and its contents?" : `Delete this ${target?.kind ?? "item"}?`}
      description={
        target ? (folder ? `“${target.name}” and everything inside it will be moved to Deleted.` : `“${target.name}” will be removed from Inkeep.`) : undefined
      }
      submitLabel="Delete"
      busy={busy}
      error={error}
      onSubmit={() => {
        if (target) onConfirm(target);
      }}
    >
      <Alert tone="warning">
        {folder ? "Nested folders and bookmarks are included." : "You can restore bookmarks from Deleted; pins are removed permanently."}
      </Alert>
    </FormDialog>
  );
}

export { InkeepConsoleDeleteConfirmation };
