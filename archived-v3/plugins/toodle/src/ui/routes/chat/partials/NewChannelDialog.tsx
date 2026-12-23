import { useState } from "react";
import { Button, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, Input, Label } from "@twodb/blocks";

/** New-channel dialog. Presentational. */
export interface NewChannelDialogProps {
  open: boolean;
  busy?: boolean;
  error?: string | null;
  onCreate: (name: string, topic: string) => void;
  onClose: () => void;
}

export function NewChannelDialog(props: NewChannelDialogProps) {
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");

  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>New channel</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="new-channel-name">Name</Label>
            <Input
              id="new-channel-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. engineering"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === "Enter" && name.trim()) props.onCreate(name.trim(), topic.trim());
              }}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="new-channel-topic">Topic (optional)</Label>
            <Input id="new-channel-topic" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="What's this channel about?" />
          </div>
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
          <Button size="sm" disabled={!name.trim() || props.busy} onClick={() => props.onCreate(name.trim(), topic.trim())}>
            Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
