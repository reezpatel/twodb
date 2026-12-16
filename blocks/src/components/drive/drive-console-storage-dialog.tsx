import * as React from "react";
import { Loader2, Plus } from "lucide-react";
import { Alert } from "../design-elements/atoms/alert/alert";
import { Button } from "../design-elements/atoms/button/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog/dialog";
import { Field } from "../ui/field/field";
import { Input } from "../design-elements/atoms/input/input";

export interface DriveConsoleStorageDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  busy?: boolean;
  error?: string | null;
  onSubmit: (name: string) => Promise<boolean>;
}

/** Creates another named drive in Console-managed storage; no backend configuration. */
export function DriveConsoleStorageDialog({ open, onOpenChange, busy, error, onSubmit }: DriveConsoleStorageDialogProps) {
  const [name, setName] = React.useState("");
  const submit = async () => {
    if (!name.trim()) return;
    if (await onSubmit(name.trim())) {
      setName("");
      onOpenChange(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>New virtual storage</DialogTitle>
          <DialogDescription>Create a separate folder in your Console-managed storage. No bucket or credentials are needed.</DialogDescription>
        </DialogHeader>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <Field label="Name" htmlFor="console-storage-name">
            <Input id="console-storage-name" placeholder="e.g. Shared files" value={name} onChange={(event) => setName(event.target.value)} autoFocus />
          </Field>
          <DialogFooter className="mt-4">
            <Button type="submit" disabled={busy || !name.trim()}>
              {busy ? <Loader2 className="animate-spin" /> : <Plus />}
              {busy ? "Creating…" : "Create storage"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
