import { useState } from "react";
import { Button, CommandBlock, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, Field, FormDialog, Input, Text } from "@twodb/blocks";
import type { Runner } from "../lib/dispatch-client.js";
import { useGatewayUrl } from "../lib/use-gateway-url.js";

export interface AddRunnerDialogProps {
  onClose: () => void;
  onCreate: (input: { name?: string }) => Promise<{ runner: Runner; key: string }>;
}

export function AddRunnerDialog(props: AddRunnerDialogProps) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ runner: Runner; key: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const gatewayUrl = useGatewayUrl();

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      setCreated(await props.onCreate({ name: name.trim() || undefined }));
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (created) {
    const command = `two-runner --gateway ${gatewayUrl} --key ${created.key} --name ${created.runner.name}`;
    return (
      <Dialog open onOpenChange={(open) => !open && props.onClose()}>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>Runner created</DialogTitle>
          </DialogHeader>
          <Text variant="muted">
            Start the agent on <strong className="text-ink">{created.runner.name}</strong> with this command. The key is shown only once.
          </Text>
          <CommandBlock command={command} />
          <Text variant="caption">Keep this command private. You can revoke access by removing the runner.</Text>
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
    <FormDialog open onOpenChange={(open) => !open && props.onClose()} title="Add a runner" size="lg" submitLabel={busy ? "Creating…" : "Create runner"} busy={busy} onSubmit={() => void submit()} error={error}>
      <Field label="Friendly name" htmlFor="dispatch-runner-name">
        <Input id="dispatch-runner-name" value={name} placeholder="build-machine (auto-generated if empty)" onChange={(event) => setName(event.target.value)} />
      </Field>
    </FormDialog>
  );
}
