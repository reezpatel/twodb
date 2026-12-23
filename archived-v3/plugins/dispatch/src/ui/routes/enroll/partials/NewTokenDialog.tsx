import { useState } from "react";
import { Button, CommandBlock, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, Field, FormDialog, Input, Text } from "@twodb/blocks";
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

  if (created) {
    const command = `two-runner --gateway ${gatewayUrl} --enroll ${created.key} --name my-machine`;
    return (
      <Dialog open onOpenChange={(open) => !open && props.onClose()}>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>Enrollment key created</DialogTitle>
          </DialogHeader>
          <Text variant="muted">
            Run this command on each machine to join as <strong className="text-ink">{created.name}</strong>. This secret is shown only once.
          </Text>
          <CommandBlock command={command} />
          <DialogFooter>
            <Button size="sm" onClick={props.onClose}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <FormDialog open onOpenChange={(open) => !open && props.onClose()} title="New enrollment key" size="lg" submitLabel={props.busy ? "Creating…" : "Create key"} busy={props.busy} onSubmit={() => void submit()} error={error}>
      <Field label="Name" htmlFor="dispatch-token-name">
        <Input id="dispatch-token-name" value={name} placeholder="Office machines" onChange={(event) => setName(event.target.value)} />
      </Field>
      <Field label="Expires in days (optional)" htmlFor="dispatch-token-expiry">
        <Input id="dispatch-token-expiry" type="number" min="1" max="3650" value={expiresInDays} placeholder="Never expires" onChange={(event) => setExpiresInDays(event.target.value)} />
      </Field>
    </FormDialog>
  );
}
