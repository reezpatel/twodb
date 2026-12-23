import { useEffect, useState } from "react";
import { AgentAccessPicker, Checkbox, Field, FormDialog, Input, Label, ScopePicker, Select, Switch, ToggleChipGroup } from "@twodb/blocks";
import { type ConnectorInstance, type ConnectorTemplate, type FieldOption, type Scope } from "./lib/toolkit-client.js";
import { useToolkit } from "./lib/toolkit-context.js";
import type { ToolkitData } from "./hooks/useToolkitData.js";

/** A multiselect field is stored as a JSON array string; anything unparseable reads as "nothing selected". */
export function parseMultiValue(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

/** Configure (create) or edit a connector instance. Health-checks on save. */
export function InstanceDialog({
  data,
  template,
  initial,
  onClose,
}: {
  data: ToolkitData;
  template: ConnectorTemplate;
  initial: ConnectorInstance | null;
  onClose: () => void;
}) {
  const { client: toolkitClient } = useToolkit();
  const [name, setName] = useState(initial?.name ?? "");
  const [values, setValues] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const f of template.fields) out[f.key] = initial?.config[f.key] ?? "";
    return out;
  });
  const [scope, setScope] = useState<Scope>(initial?.scope ?? { all: true, ids: [] });
  const [agentIds, setAgentIds] = useState<string[]>(initial?.agentIds ?? []);
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [force, setForce] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => setErr(null), [name, values, scope]);

  // Options for `select` fields (e.g. the runners an ai-runner connector can use), loaded once per dialog.
  const [options, setOptions] = useState<Record<string, { items: FieldOption[]; error?: string } | undefined>>({});
  useEffect(() => {
    for (const f of template.fields) {
      if (f.type !== "select" && !(f.type === "multiselect" && f.source === "options")) continue;
      toolkitClient
        .fieldOptions(template.id, f.key)
        .then((items) => setOptions((o) => ({ ...o, [f.key]: { items } })))
        .catch((e: Error) => setOptions((o) => ({ ...o, [f.key]: { items: [], error: e.message } })));
    }
  }, [template]);

  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      if (initial) await toolkitClient.updateInstance(initial.id, { name: name.trim(), config: values, enabled, scope, agentIds, force });
      else await toolkitClient.createInstance({ templateId: template.id, name: name.trim(), config: values, enabled, scope, agentIds, force });
      await data.refreshInstances();
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={initial ? `Edit ${initial.name}` : `New ${template.name} instance`}
      size="lg"
      submitLabel={initial ? "Save" : "Create"}
      busy={busy}
      submitDisabled={!name.trim()}
      onSubmit={() => void save()}
      error={err}
      errorExtra={
        <span className="mt-1 flex items-center gap-1.5">
          <Checkbox id="force-save" className="size-4" checked={force} onCheckedChange={(c) => setForce(c === true)} />
          <Label htmlFor="force-save" className="text-[11px] text-ink-muted">
            Save anyway (skip health check)
          </Label>
        </span>
      }
    >
      <Field label="Instance name" size="sm">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Engineering workspace" />
      </Field>

      {template.fields.filter((f) => {
        if (template.id !== "attendee") return true;
        if (["instanceKey", "apiKey", "djangoSecret", "encryptionKey", "postgresPassword", "managedEndpoint", "managedRegion", "managedAccessKeyId", "managedSecretAccessKey"].includes(f.key)) return false;
        if (f.key.startsWith("external")) return values.storageMode === "external";
        if (f.key === "runnerStorageEndpoint") return values.storageMode !== "external";
        return true;
      }).map((f: ConnectorTemplate["fields"][number]) => {
        const opt = options[f.key];
        const label = `${f.label}${f.required !== false && !f.optional ? " *" : ""}${f.secret ? " (secret)" : ""}`;
        const hint = f.help ?? (opt && !opt.error && opt.items.length === 0 ? (f.emptyHelp ?? "No options available.") : undefined);
        return (
          <Field key={f.key} label={label} size="sm" hint={hint} error={opt?.error}>
            {f.type === "multiselect" ? (
              <ToggleChipGroup
                options={(f.source === "spaces" ? data.spaces.map((s) => ({ value: s.id, label: s.name })) : (opt?.items ?? [])).map((o) => ({ id: o.value, label: o.label }))}
                value={parseMultiValue(values[f.key])}
                onChange={(ids) => setValues({ ...values, [f.key]: JSON.stringify(ids) })}
              />
            ) : f.type === "select" ? (
              <Select
                value={values[f.key] ?? ""}
                onValueChange={(v) => setValues({ ...values, [f.key]: v })}
                options={[
                  { value: "", label: opt ? "Select…" : "Loading…" },
                  // keep a saved value visible even when its runner is currently offline
                  ...(values[f.key] && !opt?.items.some((o) => o.value === values[f.key])
                    ? [{ value: values[f.key]!, label: `${values[f.key]} (offline)` }]
                    : []),
                  ...(opt?.items.map((o) => ({ value: o.value, label: o.label })) ?? []),
                ]}
              />
            ) : (
              <Input
                type={f.secret ? "password" : "text"}
                font={f.secret || f.key === "baseUrl" || f.key === "workspaceSlug" ? "mono" : "sans"}
                value={values[f.key] ?? ""}
                onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
                placeholder={f.placeholder}
                autoComplete="off"
              />
            )}
          </Field>
        );
      })}

      <Field label="Spaces" size="sm">
        <ScopePicker spaces={data.spaces} value={scope} onChange={setScope} />
      </Field>
      <Field label="Agent access" size="sm">
        <AgentAccessPicker agents={data.agents} value={agentIds} onChange={setAgentIds} />
      </Field>
      <div className="flex items-center gap-2">
        <Switch id="inst-enabled" checked={enabled} onCheckedChange={setEnabled} />
        <Label htmlFor="inst-enabled">Enabled (broadcasts poll + tools callable)</Label>
      </div>
    </FormDialog>
  );
}
