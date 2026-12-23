import * as React from "react";
import { Loader2 } from "lucide-react";
import { Button, Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Label } from "@twodb/blocks";
import type { SpaceDialog } from "../hooks/useSpaces";

export interface SpaceFormDialogProps {
  dialog: Exclude<SpaceDialog, null>;
  busy: boolean;
  error: string | null;
  onSubmit: (name: string) => Promise<void>;
  onClose: () => void;
}

const MAX_NAME = 60;

/** Dumb/presentational — the create / rename dialog. The only local state is the text field; submit belongs to the hook. */
export function SpaceFormDialog({ dialog, busy, error, onSubmit, onClose }: SpaceFormDialogProps) {
  const initial = dialog.kind === "rename" ? dialog.space.name : "";
  const [name, setName] = React.useState(initial);
  React.useEffect(() => setName(initial), [initial]);
  const trimmed = name.trim();
  const invalid = trimmed.length > MAX_NAME ? `Keep it under ${MAX_NAME} characters` : !trimmed ? "A name is required" : null;
  const unchanged = dialog.kind === "rename" && trimmed === initial;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        className="max-w-sm"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          document.getElementById("space-name-input")?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{dialog.kind === "create" ? "New Space" : `Rename “${dialog.space.name}”`}</DialogTitle>
          <DialogDescription>
            {dialog.kind === "create"
              ? "A name your team will recognise — e.g. Research, Staging, Client A."
              : "Keys and invocations keep pointing at this Space; only the label changes."}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!invalid && !unchanged && !busy) void onSubmit(trimmed);
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor="space-name-input">Space name</Label>
            <Input
              id="space-name-input"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Research"
              maxLength={MAX_NAME + 10}
              autoComplete="off"
              disabled={busy}
              aria-invalid={Boolean(invalid) || undefined}
            />
            {invalid ? (
              <p role="alert" className="text-[12px] text-destructive">
                {invalid}
              </p>
            ) : null}
          </div>
          {error ? (
            <p role="alert" className="rounded-md border border-pin/40 bg-pin/10 px-3 py-2 text-sm text-pin">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="ghost" disabled={busy}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={busy || Boolean(invalid) || unchanged} className="gap-2">
              {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {busy ? (dialog.kind === "create" ? "Creating…" : "Saving…") : dialog.kind === "create" ? "Create Space" : "Save"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

