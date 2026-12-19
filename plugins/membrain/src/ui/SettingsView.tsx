import { useEffect, useState } from "react";
import { Alert, Button, Field, Input, NativeSelect, PageHeader, Stack, Textarea } from "@twodb/blocks";
import type { Client, ModelOption, RunnerOption, ZiaSettings } from "./client";

/** Zia itself: instruction, model, runner and working directory of the workspace's one agent. */
export function SettingsView({ client }: { client: Client }) {
  const [form, setForm] = useState<ZiaSettings | null>(null);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [runners, setRunners] = useState<RunnerOption[]>([]);
  const [status, setStatus] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void client.settings().then(setForm, (e: Error) => setStatus({ tone: "danger", text: e.message }));
    void client.options().then(
      (o) => {
        setModels(o.models ?? []);
        setRunners(o.runners ?? []);
        const bad = [o.errors?.models && `models: ${o.errors.models}`, o.errors?.runners && `runners: ${o.errors.runners}`].filter(Boolean);
        if (bad.length) setStatus({ tone: "danger", text: bad.join(" · ") });
      },
      (e: Error) => setStatus({ tone: "danger", text: `Could not load models/runners: ${e.message}` }),
    );
  }, [client]);

  if (!form) return status ? <Alert tone="danger">{status.text}</Alert> : null;
  const set = (patch: Partial<ZiaSettings>) => setForm({ ...form, ...patch });

  const save = async () => {
    setSaving(true);
    try {
      setForm(await client.saveSettings({ instruction: form.instruction, model: form.model ?? "", runner: form.runner ?? "", directory: form.directory ?? "" }));
      setStatus({ tone: "success", text: "Saved." });
    } catch (e) {
      setStatus({ tone: "danger", text: (e as Error).message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack gap="lg" padding="lg" scroll="y">
      <PageHeader title="Primary Zia" description="One Zia per workspace — this is its configuration." />
      {status ? <Alert tone={status.tone}>{status.text}</Alert> : null}
      <Field label="Model" hint="Models from Two Router.">
        <NativeSelect value={form.model ?? ""} onChange={(e) => set({ model: e.target.value || null })}>
          <option value="">Select a model…</option>
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.id}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Runner" hint="Online Dispatch runner where Zia's machine tools execute.">
        <NativeSelect value={form.runner ?? ""} onChange={(e) => set({ runner: e.target.value || null })}>
          <option value="">Select a runner…</option>
          {runners.map((r) => (
            <option key={r.id} value={r.name}>
              {r.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Working directory" hint="Created on the runner if missing. Defaults to /tmp/decode-zia.">
        <Input value={form.directory ?? ""} onChange={(e) => set({ directory: e.target.value })} />
      </Field>
      <Field label="Instruction" hint="Added to Zia's system prompt.">
        <Textarea value={form.instruction} onChange={(e) => set({ instruction: e.target.value })} />
      </Field>
      <Stack direction="row">
        <Button variant="primary" disabled={saving} onClick={() => void save()}>
          Save
        </Button>
      </Stack>
    </Stack>
  );
}
