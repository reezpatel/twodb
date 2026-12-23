import { Loader2 } from "lucide-react";
import { Alert } from "../../design-elements/atoms/alert/alert";
import { Button } from "../../design-elements/atoms/button/button";
import { Input } from "../../design-elements/atoms/input/input";
import { Select } from "../../design-elements/atoms/select/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../ui/dialog/dialog";
import { Field } from "../../ui/field/field";
import { Textarea } from "../../ui/form/textarea";
import { TagInput } from "../../ui/tag-input/tag-input";
import type { InkeepConsoleBoard, InkeepConsoleEditPinPatch, InkeepConsoleEditPinValue } from "./types";

export interface InkeepConsoleEditPinDialogProps {
  open: boolean;
  sourceUrl?: string | null;
  boards: InkeepConsoleBoard[];
  value: InkeepConsoleEditPinValue;
  tagSuggestions?: string[];
  busy?: boolean;
  error?: string | null;
  onValueChange: (value: InkeepConsoleEditPinValue) => void;
  onOpenChange: (open: boolean) => void;
  onSave: (patch: InkeepConsoleEditPinPatch) => void;
}

function InkeepConsoleEditPinDialog({
  open,
  sourceUrl,
  boards,
  value,
  tagSuggestions = [],
  busy,
  error,
  onValueChange,
  onOpenChange,
  onSave,
}: InkeepConsoleEditPinDialogProps) {
  const patch = (next: Partial<InkeepConsoleEditPinValue>) => onValueChange({ ...value, ...next });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <DialogContent scroll="body">
        <DialogHeader>
          <DialogTitle>Edit pin</DialogTitle>
          <DialogDescription className="truncate">{sourceUrl ?? "media pin"}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy)
              onSave({
                boardId: value.boardId,
                title: value.title.trim() || null,
                description: value.description.trim() || null,
                note: value.note.trim() || null,
                tags: value.tags,
              });
          }}
        >
          <Field label="Title" htmlFor="inkeep-edit-pin-title">
            <Input id="inkeep-edit-pin-title" value={value.title} onChange={(event) => patch({ title: event.target.value })} disabled={busy} />
          </Field>
          <Field label="Description" htmlFor="inkeep-edit-pin-description">
            <Textarea
              id="inkeep-edit-pin-description"
              value={value.description}
              onChange={(event) => patch({ description: event.target.value })}
              rows={3}
              disabled={busy}
            />
          </Field>
          <Field label="Note" htmlFor="inkeep-edit-pin-note">
            <Textarea id="inkeep-edit-pin-note" value={value.note} onChange={(event) => patch({ note: event.target.value })} rows={2} disabled={busy} />
          </Field>
          <Field label="Tags">
            <TagInput tags={value.tags} onChange={(tags) => patch({ tags })} suggestions={tagSuggestions} />
          </Field>
          <Field label="Board" htmlFor="inkeep-edit-pin-board">
            <Select
              id="inkeep-edit-pin-board"
              aria-label="Board"
              value={value.boardId}
              onValueChange={(boardId) => patch({ boardId })}
              options={boards.map((board) => ({ value: board.id, label: board.name }))}
              disabled={busy}
            />
          </Field>
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <DialogFooter>
            <Button type="button" variant="secondary" disabled={busy} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !value.boardId}>
              {busy ? <Loader2 className="animate-spin" /> : null}
              {busy ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export { InkeepConsoleEditPinDialog };
