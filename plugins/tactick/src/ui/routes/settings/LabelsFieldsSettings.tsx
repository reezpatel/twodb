import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button, ColorInput, IconButton, Input, Select } from "@twodb/blocks";
import { Group, randomColor, rowCls } from "./parts";
import { del, patch, post } from "../../lib/api";
import { useApiMutation } from "../../lib/queries";
import { useProjectCtx } from "../../lib/project-context";
import type { CustomField, FieldType } from "../../lib/types";

export function LabelsSettings() {
  const { project, config } = useProjectCtx();
  const base = `/projects/${project.key}`;
  const [name, setName] = useState(""),
    [group, setGroup] = useState(""),
    [gname, setGname] = useState("");
  const add = useApiMutation(() => post(`${base}/labels`, { name, color: randomColor(), groupId: group || null }), { onSuccess: () => setName("") });
  const upd = useApiMutation((v: { id: string } & Record<string, unknown>) => patch(`${base}/labels/${v.id}`, v));
  const remove = useApiMutation((id: string) => del(`${base}/labels/${id}`));
  const addGroup = useApiMutation(() => post(`${base}/label-groups`, { name: gname }), { onSuccess: () => setGname("") });
  const removeGroup = useApiMutation((id: string) => del(`${base}/label-groups/${id}`));
  return (
    <>
      <Group title="Labels" hint="Free-form tags. Put them in groups to keep big sets tidy.">
        <div className="flex flex-col gap-1.5">
          {config.labels.map((l) => (
            <div key={l.id} className={rowCls}>
              <ColorInput value={l.color} onChange={(color) => upd.mutate({ id: l.id, color })} />
              <Input
                appearance="bare"
                size="sm"
                key={l.name}
                defaultValue={l.name}
                onBlur={(e) => e.target.value.trim() && e.target.value !== l.name && upd.mutate({ id: l.id, name: e.target.value.trim() })}
                aria-label="Label name"
              />
              <Select
                size="sm"
                span="sm"
                value={l.groupId ?? ""}
                onChange={(e) => upd.mutate({ id: l.id, groupId: e.target.value || null })}
                aria-label="Group"
              >
                <option value="">No group</option>
                {config.labelGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </Select>
              <IconButton label={`Delete ${l.name}`} variant="danger" size="sm" onClick={() => remove.mutate(l.id)}>
                <Trash2 />
              </IconButton>
            </div>
          ))}
        </div>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) add.mutate();
          }}
        >
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="New label" span="md" />
          <Select value={group} onChange={(e) => setGroup(e.target.value)} span="md">
            <option value="">No group</option>
            {config.labelGroups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </Select>
          <Button type="submit" size="sm" disabled={!name.trim()}>
            <Plus />
            Add
          </Button>
        </form>
        {add.error ? <p className="text-sm text-destructive">{(add.error as Error).message}</p> : null}
      </Group>
      <Group title="Label groups">
        <div className="flex flex-wrap gap-2">
          {config.labelGroups.map((g) => (
            <span key={g.id} className="inline-flex items-center gap-1 rounded-full border border-outline px-3 py-1 text-sm">
              {g.name}
              <IconButton label={`Delete group ${g.name}`} variant="danger" size="sm" onClick={() => removeGroup.mutate(g.id)}>
                <Trash2 />
              </IconButton>
            </span>
          ))}
        </div>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (gname.trim()) addGroup.mutate();
          }}
        >
          <Input value={gname} onChange={(e) => setGname(e.target.value)} placeholder="New group" span="md" />
          <Button type="submit" size="sm" variant="secondary" disabled={!gname.trim()}>
            <Plus />
            Add group
          </Button>
        </form>
      </Group>
    </>
  );
}

function FieldRow({ f, base }: { f: CustomField; base: string }) {
  const [opt, setOpt] = useState("");
  const upd = useApiMutation((v: Record<string, unknown>) => patch(`${base}/custom-fields/${f.id}`, v));
  const remove = useApiMutation(() => del(`${base}/custom-fields/${f.id}`));
  const addOpt = useApiMutation(() => post(`${base}/custom-fields/${f.id}/options`, { label: opt, color: randomColor() }), { onSuccess: () => setOpt("") });
  const delOpt = useApiMutation((id: string) => del(`${base}/custom-fields/${f.id}/options/${id}`));
  const updOpt = useApiMutation((v: { id: string } & Record<string, unknown>) => patch(`${base}/custom-fields/${f.id}/options/${v.id}`, v));
  return (
    <div className="flex flex-col gap-2 rounded-md border border-outline p-3">
      <div className="flex items-center gap-2">
        <Input
          appearance="bare"
          size="sm"
          key={f.name}
          defaultValue={f.name}
          emphasis="strong"
          onBlur={(e) => e.target.value.trim() && e.target.value !== f.name && upd.mutate({ name: e.target.value.trim() })}
          aria-label="Field name"
        />
        <span className="rounded-full bg-paper-grid px-2 py-0.5 text-xs text-ink-muted">{f.type}</span>
        <IconButton
          label={`Delete ${f.name}`}
          variant="danger"
          size="sm"
          onClick={() => confirm(`Delete field “${f.name}” and all its values?`) && remove.mutate()}
        >
          <Trash2 />
        </IconButton>
      </div>
      {f.type === "select" ? (
        <div className="flex flex-wrap items-center gap-2">
          {f.options.map((o) => (
            <span key={o.id} className="inline-flex items-center gap-1.5 rounded-full border border-outline px-2 py-0.5 text-xs">
              <ColorInput value={o.color} onChange={(color) => updOpt.mutate({ id: o.id, color })} />
              {o.label}
              <IconButton label={`Remove ${o.label}`} variant="danger" size="sm" onClick={() => delOpt.mutate(o.id)}>
                <Trash2 />
              </IconButton>
            </span>
          ))}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (opt.trim()) addOpt.mutate();
            }}
          >
            <Input appearance="bare" size="sm" span="sm" value={opt} onChange={(e) => setOpt(e.target.value)} placeholder="Add option…" />
          </form>
        </div>
      ) : null}
    </div>
  );
}

export function FieldsSettings() {
  const { project, config } = useProjectCtx();
  const base = `/projects/${project.key}`;
  const [name, setName] = useState(""),
    [type, setType] = useState<FieldType>("text");
  const add = useApiMutation(() => post(`${base}/custom-fields`, { name, type }), { onSuccess: () => setName("") });
  return (
    <Group title="Custom fields" hint="Extra properties shown on every ticket. A field's type can't be changed after it's created.">
      <div className="flex flex-col gap-2">
        {config.customFields.map((f) => (
          <FieldRow key={f.id} f={f} base={base} />
        ))}
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) add.mutate();
        }}
      >
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="New field name" span="md" />
        <Select value={type} onChange={(e) => setType(e.target.value as FieldType)} span="sm">
          {["text", "number", "date", "select", "checkbox", "url"].map((t) => (
            <option key={t}>{t}</option>
          ))}
        </Select>
        <Button type="submit" size="sm" disabled={!name.trim()}>
          <Plus />
          Add
        </Button>
      </form>
    </Group>
  );
}
