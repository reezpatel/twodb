import { ProviderIcon } from "@twodb/agent-chat/ProviderIcon";
import { messageOf } from "@twodb/app-kit";
import { Checkbox, ChoicePicker, CodeField, ExpressionField, Field, IconButton, Input, ModelPicker, Select, Stack, Button, Text, type ExpressionSuggestion, type ModelGroup } from "@twodb/blocks";
import { Plus, X } from "lucide-react";
import { createContext, useContext, useId, useMemo, useState } from "react";
import type { Problem } from "../api/kinetic.ts";
import { KINDS, readFields, writeFields, type FieldDef, type Kind } from "../lib/fields.ts";
import { chosen, NO_ID } from "../lib/ids.ts";
import { useHost, useRead } from "../parts/data.ts";
import { CredentialDialog } from "../pages/CredentialsPage.tsx";

/** What all fields of an opened step or trigger need. */
export interface Around {
  suggestions: ExpressionSuggestion[];
  problems: Problem[];
  readOnly: boolean;
  /** What an expression gives with the last values, by the path of its field. */
  previews: Record<string, string>;
}
export const AroundContext = createContext<Around>({ suggestions: [], problems: [], readOnly: false, previews: {} });
export const useAround = () => useContext(AroundContext);
/** What the server found wrong with this field. */
export function useWrong(field: string) {
  const all = useAround().problems.filter((p) => p.field === field);
  return { error: all.filter((p) => p.stops).map((p) => p.text).join(" ") || undefined, hint: all.filter((p) => !p.stops).map((p) => p.text).join(" ") || undefined };
}

interface TextProps {
  label: string;
  field: string;
  value: string;
  onChange: (text: string) => void;
  hint?: string;
  lines?: "auto" | "several";
  font?: "sans" | "mono";
  required?: boolean;
  placeholder?: string;
}
/** A text that may contain `{{ .. }}`. */
export function Words({ label, field, value, onChange, hint, lines = "auto", ...rest }: TextProps) {
  const { suggestions, previews, readOnly } = useAround();
  const wrong = useWrong(field);
  return <ExpressionField label={label} value={value} onChange={onChange} suggestions={suggestions} preview={previews[field]} error={wrong.error} hint={wrong.hint ?? hint} lines={lines} disabled={readOnly} {...rest} />;
}
/** One thing out of a list of the server, such as a model. */
export function One({ label, field, what, value, onChange, hint, optional = false }: { label: string; field: string; what: string; value: string | null; onChange: (value: string | null) => void; hint?: string; optional?: boolean }) {
  const { readOnly } = useAround();
  const load = useChoices(what);
  const id = useId();
  return (
    <Field label={label} htmlFor={id} error={useWrong(field).error} hint={hint}>
      <ChoicePicker id={id} label={label} values={chosen(value) ? [value] : []} onPick={(v) => onChange(v as string)} onClear={optional ? () => onChange(null) : undefined} load={load} disabled={readOnly} />
    </Field>
  );
}
const ALL_MODELS = { action: "kinetic.models", field: "", input: null as never, search: "" };
/** Of all accounts in TwoRouter. */
export function Model({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { readOnly } = useAround();
  const all = useRead("value", "kinetic.choices", ALL_MODELS);
  const groups = useMemo(() => {
    const by = Map.groupBy((all.data ?? []).map((m) => m.value as unknown as string), (id) => id.split("/")[0]!);
    const found: ModelGroup[] = [...by].map(([id, models]) => ({ id, label: id, icon: <ProviderIcon name={id} />, models: models.map((m) => ({ id: m, label: m.slice(id.length + 1) || m })) }));
    // It stays visible, also if its account is gone.
    return value && !found.some((g) => g.models.some((m) => m.id === value)) ? [...found, { id: "gone", label: all.data ? "Not available" : "Chosen", models: [{ id: value, label: value }] }] : found;
  }, [all.data, value]);
  return (
    <Field label="Model" error={useWrong("model").error ?? (all.error ? messageOf(all.error) : undefined)}>
      <ModelPicker groups={groups} value={value} onChange={onChange} span="full" disabled={readOnly} />
    </Field>
  );
}
export function Several({ label, field, what, values, onChange, hint }: { label: string; field: string; what: string; values: string[]; onChange: (values: string[]) => void; hint?: string }) {
  const { readOnly } = useAround();
  const load = useChoices(what);
  const id = useId();
  return (
    <Field label={label} htmlFor={id} error={useWrong(field).error} hint={hint}>
      <ChoicePicker id={id} label={label} many values={values} onPick={(v, on) => onChange(on ? [...values, v as string] : values.filter((x) => x !== v))} load={load} disabled={readOnly} />
    </Field>
  );
}
export function useChoices(what: string) {
  const host = useHost();
  return (search: string) => host.call("kinetic.choices", { action: what, field: "", input: null as never, search }).then((all) => all as { value: unknown; name: string }[]);
}

const NEW = "new credential";
export function CredentialSelect({ label, value, onChange, plain = false, hint }: { label: string; value: string | null; onChange: (id: string | null) => void; plain?: boolean; hint?: string }) {
  const { readOnly } = useAround();
  const all = useRead("credentials", "kinetic.credential.list", {});
  const [adding, setAdding] = useState(false);
  const shown = (all.data ?? []).filter((c) => plain || c.how.kind !== "plain");
  const gone = chosen(value) && all.data && !shown.some((c) => c.id === value);
  return (
    <>
      <Field label={label} hint={hint} error={gone ? "This credential does not exist any more." : undefined}>
        <Select
          value={chosen(value) ?? ""}
          disabled={readOnly}
          onValueChange={(v) => (v === NEW ? setAdding(true) : onChange(v || null))}
          options={[{ value: "", label: "None" }, ...shown.map((c) => ({ value: c.id as string, label: c.name })), ...(gone ? [{ value: value!, label: "Deleted" }] : []), { value: NEW, label: "New credential\u2026" }]}
        />
      </Field>
      {adding ? <CredentialDialog kind={plain ? "plain" : "bearer"} onDone={(c) => onChange(c.id)} onClose={() => setAdding(false)} /> : null}
    </>
  );
}

type Pairs = Record<string, string>;
/** Names with a value each, such as headers. */
export function PairList({ label, field, value, onChange, add, name = "Name", hint }: { label: string; field: string; value: Pairs; onChange: (value: Pairs) => void; add: string; name?: string; hint?: string }) {
  const { readOnly } = useAround();
  const all = Object.entries(value);
  const set = (i: number, k: string, v: string) => onChange(Object.fromEntries(all.map((e, n) => (n === i ? [k, v] : e))));
  return (
    <Field label={label} role="group" aria-label={label} hint={hint}>
      <Stack gap="sm">
        {all.map(([k, v], i) => (
          <Stack key={i} direction="row" gap="xs" align="start">
            <Stack grow gap="xs">
              <PairName label={`${name} ${i + 1}`} name={k} taken={all.map((e) => e[0]).filter((_, n) => n !== i)} onChange={(to) => set(i, to, v)} />
              <Words label={k || "Value"} field={`${field}.${k}`} value={v} onChange={(to) => set(i, k, to)} />
            </Stack>
            <IconButton label={`Remove ${k || "this"}`} disabled={readOnly} onClick={() => onChange(Object.fromEntries(all.filter((_, n) => n !== i)))}>
              <X />
            </IconButton>
          </Stack>
        ))}
        <AddOne disabled={readOnly || "" in value} onClick={() => onChange({ ...value, "": "" })}>
          {add}
        </AddOne>
      </Stack>
    </Field>
  );
}
function PairName({ label, name, taken, onChange }: { label: string; name: string; taken: string[]; onChange: (name: string) => void }) {
  const [text, setText] = useState(name);
  const twice = taken.includes(text);
  return <Input aria-label={label} placeholder="Name" font="mono" value={text} aria-invalid={twice} disabled={useAround().readOnly} onChange={(e) => (setText(e.target.value), taken.includes(e.target.value) || onChange(e.target.value))} />;
}
/** Environment variables with the credential that is in each. */
export function SecretList({ value, onChange }: { value: Pairs; onChange: (value: Pairs) => void }) {
  const { readOnly } = useAround();
  const all = Object.entries(value);
  const set = (i: number, k: string, v: string) => onChange(Object.fromEntries(all.map((e, n) => (n === i ? [k, v] : e))));
  return (
    <Field label="Secrets" role="group" aria-label="Secrets" hint="Credentials as environment variables. They are never shown in runs.">
      <Stack gap="sm">
        {all.map(([k, v], i) => (
          <Stack key={i} direction="row" gap="xs" align="start">
            <Stack grow gap="xs">
              <PairName label={`Variable ${i + 1}`} name={k} taken={all.map((e) => e[0]).filter((_, n) => n !== i)} onChange={(to) => set(i, to, v)} />
              <CredentialSelect label="Credential" plain value={v || null} onChange={(id) => set(i, k, id ?? NO_ID)} />
            </Stack>
            <IconButton label={`Remove ${k || "this"}`} disabled={readOnly} onClick={() => onChange(Object.fromEntries(all.filter((_, n) => n !== i)))}>
              <X />
            </IconButton>
          </Stack>
        ))}
        <AddOne disabled={readOnly || "" in value} onClick={() => onChange({ ...value, "": NO_ID })}>
          Add a secret
        </AddOne>
      </Stack>
    </Field>
  );
}
export function AddOne({ children, disabled, onClick }: { children: string; disabled?: boolean; onClick: () => void }) {
  return (
    <Button variant="dashed" size="sm" width="full" disabled={disabled} onClick={onClick}>
      <Plus /> {children}
    </Button>
  );
}

const UNITS = { s: 1, min: 60, h: 3600, d: 86400 } as const;
type Unit = keyof typeof UNITS;
/** Seconds, in the unit that fits. */
export function Seconds({ label, value, onChange, optional = false, hint, field = "", units = ["s", "min", "h", "d"] }: { label: string; value: number | null; onChange: (seconds: number | null) => void; optional?: boolean; hint?: string; field?: string; units?: Unit[] }) {
  const { readOnly } = useAround();
  const fits = (v: number) => [...units].reverse().find((u) => v % UNITS[u] === 0) ?? units[0]!;
  const [unit, setUnit] = useState<Unit>(() => (value ? fits(value) : (units[1] ?? units[0]!)));
  const [text, setText] = useState(value ? String(value / UNITS[unit]) : "");
  const send = (t: string, u: Unit) => {
    const n = Number(t);
    if (t.trim() === "" && optional) onChange(null);
    else if (Number.isFinite(n) && n > 0) onChange(Math.max(1, Math.round(n * UNITS[u])));
  };
  return (
    <Field label={label} hint={hint} error={useWrong(field || " ").error}>
      <Stack direction="row" gap="xs">
        <Input aria-label={label} type="number" min={1} value={text} placeholder={optional ? "Not set" : undefined} disabled={readOnly} onChange={(e) => (setText(e.target.value), send(e.target.value, unit))} />
        <Select aria-label={`Unit of: ${label}`} span="xs" value={unit} disabled={readOnly} onValueChange={(u) => (setUnit(u as Unit), send(text, u as Unit))} options={units.map((u) => ({ value: u, label: { s: "sec", min: "min", h: "hours", d: "days" }[u] }))} />
      </Stack>
    </Field>
  );
}
export function Count({ label, value, onChange, least = 0, most, hint, field = "" }: { label: string; value: number; onChange: (n: number) => void; least?: number; most: number; hint?: string; field?: string }) {
  const [text, setText] = useState(String(value));
  const { readOnly } = useAround();
  return (
    <Field label={label} hint={hint} error={useWrong(field || " ").error}>
      <Input
        type="number"
        min={least}
        max={most}
        value={text}
        disabled={readOnly}
        onChange={(e) => {
          setText(e.target.value);
          const n = Math.round(Number(e.target.value));
          if (e.target.value && n >= least && n <= most) onChange(n);
        }}
        onBlur={() => setText(String(value))}
      />
    </Field>
  );
}

/** Which fields an answer or an input has. What it cannot show is written as JSON Schema. */
export function FieldsEditor({ label, hint, value, onChange }: { label: string; hint: string; value: unknown; onChange: (schema: unknown) => void }) {
  const { readOnly } = useAround();
  // While somebody writes, two fields can have the same name, which a schema cannot.
  const [all, setAll] = useState<FieldDef[] | undefined>(() => readFields(value));
  if (!all) return <JsonValue label={`${label}, as JSON Schema`} value={value} onChange={onChange} hint={hint} />;
  const change = (next: FieldDef[]) => (setAll(next), onChange(writeFields(next.filter((f, i) => f.name && next.findIndex((o) => o.name === f.name) === i))));
  const set = (i: number, c: Partial<FieldDef>) => change(all.map((f, n) => (n === i ? { ...f, ...c } : f)));
  return (
    <Field label={label} hint={hint} role="group" aria-label={label}>
      <Stack gap="md">
        {all.map((f, i) => (
          <Stack key={i} gap="xs" divider={i ? "top" : "none"}>
            <Stack direction="row" gap="xs" align="center">
              <Input aria-label={`Name of field ${i + 1}`} placeholder="Name" font="mono" value={f.name} aria-invalid={all.some((o, n) => n !== i && o.name === f.name)} disabled={readOnly} onChange={(e) => set(i, { name: e.target.value.replace(/[^\p{L}\p{N}_]/gu, "_") })} />
              <Select aria-label={`Kind of ${f.name || "this field"}`} span="sm" value={f.kind} disabled={readOnly} onValueChange={(k) => set(i, { kind: k as Kind })} options={Object.entries(KINDS).map(([v, l]) => ({ value: v, label: l }))} />
              <IconButton label={`Remove ${f.name || "this field"}`} disabled={readOnly} onClick={() => change(all.filter((_, n) => n !== i))}>
                <X />
              </IconButton>
            </Stack>
            {f.kind === "enum" ? <Input aria-label={`What ${f.name || "it"} can be`} placeholder="high, normal, low" defaultValue={f.options.join(", ")} disabled={readOnly} onChange={(e) => set(i, { options: [...new Set(e.target.value.split(",").map((o) => o.trim()).filter(Boolean))] })} /> : null}
            <Input aria-label={`What ${f.name || "this field"} is`} placeholder="What it is" value={f.about} disabled={readOnly} onChange={(e) => set(i, { about: e.target.value })} />
            <Check label="Always needed" on={f.needed} onChange={(needed) => set(i, { needed })} />
          </Stack>
        ))}
        <AddOne disabled={readOnly} onClick={() => change([...all, { name: "", kind: "string", about: "", needed: true, options: [] }])}>
          Add a field
        </AddOne>
      </Stack>
    </Field>
  );
}
export function Check({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  const id = useId();
  return (
    <Stack direction="row" gap="sm" align="center">
      <Checkbox id={id} checked={on} disabled={useAround().readOnly} onCheckedChange={(v) => onChange(v === true)} />
      <Text as="span">
        <label htmlFor={id}>{label}</label>
      </Text>
    </Stack>
  );
}
/** Any value as JSON. What cannot be read stays in the field, and is not saved. */
export function JsonValue({ label, value, onChange, hint, field = "", height = "auto" }: { label: string; value: unknown; onChange: (value: unknown) => void; hint?: string; field?: string; height?: "auto" | "md" }) {
  const { suggestions, readOnly } = useAround();
  const wrong = useWrong(field || " ");
  const [text, setText] = useState(() => (value === null || value === undefined ? "" : JSON.stringify(value, null, 2)));
  const [bad, setBad] = useState<string>();
  return (
    <CodeField
      label={label}
      language="json"
      height={height}
      value={text}
      readOnly={readOnly}
      suggestions={suggestions}
      hint={hint}
      error={bad ?? wrong.error}
      onChange={(t) => {
        setText(t);
        if (!t.trim()) return setBad(undefined), onChange(null);
        try {
          const v: unknown = JSON.parse(t);
          setBad(undefined);
          onChange(v);
        } catch {
          setBad("This is no JSON yet, so it is not saved.");
        }
      }}
    />
  );
}
