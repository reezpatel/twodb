import { useState } from "react";
import { ExecOutput, Field, FormDialog, Input } from "@twodb/blocks";
import type { ExecResult, Runner } from "../../../lib/dispatch-client.js";
import { useDispatchClient } from "../../../lib/dispatch-context.js";

export interface RunnerExecDialogProps {
  runner: Runner;
  onClose: () => void;
}

/** One-shot exec on a runner: type a command, get buffered output back. */
export function RunnerExecDialog(props: RunnerExecDialogProps) {
  const client = useDispatchClient();
  const [command, setCommand] = useState("");
  const [cwd, setCwd] = useState("");
  const [result, setResult] = useState<ExecResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    if (!command || busy) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await client.exec.run({ runnerId: props.runner.name, command, cwd: cwd.trim() || undefined }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && props.onClose()}
      title={`Exec on ${props.runner.name}`}
      size="lg"
      submitLabel={busy ? "Running…" : "Run"}
      cancelLabel="Close"
      busy={busy}
      submitDisabled={!command}
      onSubmit={() => void run()}
      error={error}
    >
      <Field label="Working directory (optional)" htmlFor="exec-cwd">
        <Input id="exec-cwd" font="mono" size="sm" value={cwd} placeholder="/home/user/project" onChange={(e) => setCwd(e.target.value)} />
      </Field>
      <Field label="Command" htmlFor="exec-cmd">
        <Input id="exec-cmd" font="mono" size="sm" value={command} placeholder="uname -a" onChange={(e) => setCommand(e.target.value)} />
      </Field>
      {result ? <ExecOutput exitCode={result.exitCode} durationMs={result.durationMs} stdout={result.stdout} stderr={result.stderr} /> : null}
    </FormDialog>
  );
}
