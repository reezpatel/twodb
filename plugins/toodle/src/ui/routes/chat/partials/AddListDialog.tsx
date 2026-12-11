import { useEffect, useState } from "react";
import { Button, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, Input, Label } from "@twodb/blocks";
import type { Space } from "../../../lib/chat-client";
import { SpacePicker } from "./SpacePicker";

/** Creates an isolated top-level conversation list, optionally space-scoped. */
export function AddListDialog(props: {
  open: boolean;
  spaces: Space[];
  error?: string | null;
  onCreate: (name: string, spaceId?: string | null) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [spaceId, setSpaceId] = useState("");

  useEffect(() => {
    if (!props.open) return;
    setName("");
    setSpaceId("");
  }, [props.open]);

  const selectedSpace = props.spaces.find((space) => space.id === spaceId);

  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>New conversation list</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="list-name">Name</Label>
            <Input id="list-name" autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="Customers, Personal, External…" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="list-space">Scope</Label>
            <SpacePicker id="list-space" spaces={props.spaces} value={spaceId} onChange={setSpaceId} />
            <span className="text-[11px] text-muted-foreground">
              {selectedSpace ? `Only members with access to ${selectedSpace.name} can see this list.` : "Workspace lists are visible across all Spaces."}
            </span>
          </div>
          {!props.spaces.length ? (
            <p className="rounded-md border border-border bg-muted/40 px-2.5 py-2 text-[11px] text-muted-foreground">
              No Spaces are available yet. Create one in TwoDB → Spaces, or keep this list workspace-wide.
            </p>
          ) : null}
          {props.error ? (
            <p role="alert" className="text-xs text-destructive">
              {props.error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={props.onClose}>
            Cancel
          </Button>
          <Button size="sm" disabled={!name.trim()} onClick={() => props.onCreate(name.trim(), spaceId || null)}>
            Create list
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
