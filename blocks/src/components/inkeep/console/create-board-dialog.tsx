import { Loader2 } from "lucide-react";
import { Alert } from "../../design-elements/atoms/alert/alert";
import { Button } from "../../design-elements/atoms/button/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../ui/dialog/dialog";
import { Field } from "../../ui/field/field";
import { Input } from "../../design-elements/atoms/input/input";
import { Textarea } from "../../ui/form/textarea";

export interface InkeepConsoleCreateBoardDraft {
  name: string;
  description: string;
}

export interface InkeepConsoleCreateBoardDialogProps {
  open: boolean;
  value: InkeepConsoleCreateBoardDraft;
  onValueChange: (value: InkeepConsoleCreateBoardDraft) => void;
  onOpenChange: (open: boolean) => void;
  onCreate: (value: InkeepConsoleCreateBoardDraft) => void;
  busy?: boolean;
  error?: string | null;
}

function InkeepConsoleCreateBoardDialog({ open, value, onValueChange, onOpenChange, onCreate, busy, error }: InkeepConsoleCreateBoardDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New board</DialogTitle>
          <DialogDescription>Boards are visual collections of pinned links.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (value.name.trim() && !busy) onCreate({ name: value.name.trim(), description: value.description.trim() });
          }}
        >
          <Field label="Name" htmlFor="inkeep-board-name">
            <Input
              id="inkeep-board-name"
              autoFocus
              value={value.name}
              onChange={(event) => onValueChange({ ...value, name: event.target.value })}
              placeholder="e.g. Design inspiration"
              disabled={busy}
            />
          </Field>
          <Field label="Description (optional)" htmlFor="inkeep-board-description">
            <Textarea
              id="inkeep-board-description"
              value={value.description}
              onChange={(event) => onValueChange({ ...value, description: event.target.value })}
              rows={2}
              disabled={busy}
            />
          </Field>
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <DialogFooter>
            <Button type="button" variant="secondary" disabled={busy} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!value.name.trim() || busy}>
              {busy ? <Loader2 className="animate-spin" /> : null}
              {busy ? "Creating…" : "Create board"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export { InkeepConsoleCreateBoardDialog };
