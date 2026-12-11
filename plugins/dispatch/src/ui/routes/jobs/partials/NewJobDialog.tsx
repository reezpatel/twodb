import { useState } from "react";
import { Field, FormDialog, Input, Select, Textarea } from "@twodb/blocks";
import type { Runner } from "../../../lib/dispatch-client.js";

export interface NewJobDialogProps {
  runners: Runner[];
  busy: boolean;
  onClose: () => void;
  onCreate: (input: { runnerId: string; resourceId?: string; cwd?: string; command: string }) => Promise<void>;
}

/** Job launcher: pick an online runner, command, optional resourceId. */
export function NewJobDialog(props: NewJobDialogProps) {
  const online = props.runners.filter((r) => r.status === "online");
  const [runnerId, setRunnerId] = useState(online[0]?.name ?? "");
  const [resourceId, setResourceId] = useState("");
  const [cwd, setCwd] = useState("");
  const [command, setCommand] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!runnerId || !command.trim()) return;
    try {
      await props.onCreate({ runnerId, resourceId: resourceId.trim() || undefined, cwd: cwd.trim() || undefined, command });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && props.onClose()}
      title="New job"
      submitLabel={props.busy ? "Starting…" : "Start job"}
      busy={props.busy}
      submitDisabled={!runnerId || !command.trim()}
      onSubmit={() => void submit()}
      error={error}
    >
      <Field label="Runner" htmlFor="job-runner">
        <Select id="job-runner" value={runnerId} onChange={(e) => setRunnerId(e.target.value)}>
          {online.map((r) => (
            <option key={r.id} value={r.name}>
              {r.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Resource ID (optional)" htmlFor="job-resource">
        <Input id="job-resource" value={resourceId} placeholder="batch-7" onChange={(e) => setResourceId(e.target.value)} />
      </Field>
      <Field label="Working directory (optional)" htmlFor="job-cwd">
        <Input id="job-cwd" font="mono" size="sm" value={cwd} placeholder="/srv/app" onChange={(e) => setCwd(e.target.value)} />
      </Field>
      <Field label="Command" htmlFor="job-cmd">
        <Textarea id="job-cmd" font="mono" height="md" value={command} placeholder="npm run build" onChange={(e) => setCommand(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
