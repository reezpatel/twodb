import { useState } from "react";
import { Button, Dialog, DialogContent, DialogHeader, DialogTitle, Input, Label } from "@twodb/blocks";
import { CommandBlock } from "../../../components/CommandBlock.js";
import { useGatewayUrl } from "../../../lib/use-gateway-url.js";

export interface NewTokenDialogProps {
  busy: boolean;
  onClose: () => void;
  onCreate: (input: { name?: string; expiresInDays?: number }) => Promise<{ token: { name: string }; key: string } | null>;
}

/** A reusable enrollment key can join multiple machines until revoked/expired. */
export function NewTokenDialog(props: NewTokenDialogProps) {
  const [name, setName] = useState("");
  const [expiresInDays, setExpiresInDays] = useState("");
  const [created, setCreated] = useState<{ name: string; key: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const gatewayUrl = useGatewayUrl();

  const submit = async () => {
    setError(null);
    try {
      const result = await props.onCreate({ name: name.trim() || undefined, expiresInDays: Number(expiresInDays) || undefined });
      if (result) setCreated({ name: result.token.name, key: result.key });
    } catch (cause) {
      setError((cause as Error).message);
    }
  };

  const command = created ? `two-runner --gateway ${gatewayUrl} --enroll ${created.key} --name my-machine` : "";

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{created ? "Enrollment key created" : "New enrollment key"}</DialogTitle>
        </DialogHeader>
        {created ? (
          <div className="dispatch-dialog-body">
            <p className="dispatch-dialog-copy">
              Run this command on each machine to join as <strong>{created.name}</strong>. This secret is shown only once.
            </p>
            <CommandBlock command={command} />
            <div className="dispatch-dialog-actions">
              <Button size="sm" variant="primary" onClick={props.onClose}>
                Done
              </Button>
            </div>
          </div>
        ) : (
          <div className="dispatch-dialog-body">
            <div className="dispatch-field">
              <Label htmlFor="dispatch-token-name">Name</Label>
              <Input id="dispatch-token-name" value={name} placeholder="Office machines" onChange={(event) => setName(event.target.value)} />
            </div>
            <div className="dispatch-field">
              <Label htmlFor="dispatch-token-expiry">Expires in days (optional)</Label>
              <Input
                id="dispatch-token-expiry"
                type="number"
                min="1"
                max="3650"
                value={expiresInDays}
                placeholder="Never expires"
                onChange={(event) => setExpiresInDays(event.target.value)}
              />
            </div>
            {error ? (
              <p className="dispatch-error" role="alert">
                {error}
              </p>
            ) : null}
            <div className="dispatch-dialog-actions">
              <Button size="sm" variant="ghost" onClick={props.onClose}>
                Cancel
              </Button>
              <Button size="sm" variant="primary" disabled={props.busy} onClick={() => void submit()}>
                {props.busy ? "Creating…" : "Create key"}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
