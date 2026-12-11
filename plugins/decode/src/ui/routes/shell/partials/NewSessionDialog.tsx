import { useEffect, useState } from "react";
import { Field, FormDialog, Grid, Input, Select, Textarea } from "@twodb/blocks";
import type { ModelInfo, RunnerInfo } from "../../../lib/decode-client.js";

export interface NewSessionDialogProps {
  models: ModelInfo[];
  runners: RunnerInfo[];
  busy: boolean;
  onClose: () => void;
  onCreate: (input: { runner: string; directory: string; model: string; title?: string; message?: string }) => Promise<string | null>;
}

/** New session: pick runner + directory + model; optional opening message. */
export function NewSessionDialog(props: NewSessionDialogProps) {
  const [runner, setRunner] = useState(props.runners[0]?.name ?? "");
  const [directory, setDirectory] = useState("");
  const [model, setModel] = useState(props.models[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!runner && props.runners[0]) setRunner(props.runners[0].name);
    if (!model && props.models[0]) setModel(props.models[0].id);
  }, [props.runners, props.models, runner, model]);

  const submit = async () => {
    setError(null);
    if (!runner || !directory.trim()) {
      setError("runner and directory are required");
      return;
    }
    try {
      await props.onCreate({
        runner,
        directory: directory.trim(),
        model,
        title: title.trim() || undefined,
        message: message.trim() || undefined,
      });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => {
        if (!o) props.onClose();
      }}
      size="lg"
      title="New session"
      submitLabel={props.busy ? "Creating…" : "Create session"}
      busy={props.busy}
      error={error}
      onSubmit={() => void submit()}
    >
      <Grid columns={2} gap="md">
        <Field label="Runner">
          <Select value={runner} onChange={(e) => setRunner(e.target.value)}>
            {props.runners.map((r) => (
              <option key={r.name} value={r.name}>
                {r.name} · {r.kind}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Directory (on the runner)">
          <Input value={directory} placeholder="/home/user/project" font="mono" onChange={(e) => setDirectory(e.target.value)} />
        </Field>
      </Grid>
      <Field label="Model">
        <Select value={model} onChange={(e) => setModel(e.target.value)}>
          {props.models.slice(0, 400).map((m) => (
            <option key={m.id} value={m.id}>
              {m.id}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Title (optional — the agent can name it later)">
        <Input value={title} placeholder="refactor auth" onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field label="Opening message (optional)">
        <Textarea value={message} rows={3} resize="none" placeholder="What should this session do?" onChange={(e) => setMessage(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
