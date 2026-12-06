import { useState } from "react";
import { Button, Dialog, DialogContent, DialogHeader, DialogTitle, Input, Label } from "@twodb/blocks";
import type { Runner } from "../lib/dispatch-client.js";
import { CommandBlock } from "./CommandBlock.js";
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

  const command = created ? `two-runner --gateway ${gatewayUrl} --key ${created.key} --name ${created.runner.name}` : "";

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{created ? "Runner created" : "Add a runner"}</DialogTitle>
        </DialogHeader>
        {created ? (
          <div className="dispatch-dialog-body">
            <p className="dispatch-dialog-copy">
              Start the agent on <strong>{created.runner.name}</strong> with this command. The key is shown only once.
            </p>
            <CommandBlock command={command} />
            <p className="dispatch-dialog-note">Keep this command private. You can revoke access by removing the runner.</p>
            <div className="dispatch-dialog-actions">
              <Button size="sm" variant="primary" onClick={props.onClose}>
                Done
              </Button>
            </div>
          </div>
        ) : (
          <div className="dispatch-dialog-body">
            <div className="dispatch-field">
              <Label htmlFor="dispatch-runner-name">Friendly name</Label>
              <Input
                id="dispatch-runner-name"
                value={name}
                placeholder="build-machine (auto-generated if empty)"
                onChange={(event) => setName(event.target.value)}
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
              <Button size="sm" variant="primary" disabled={busy} onClick={() => void submit()}>
                {busy ? "Creating…" : "Create runner"}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
