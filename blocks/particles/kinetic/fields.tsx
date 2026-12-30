import { Plus, X } from "lucide-react";
import { createContext, useContext, useId, useState } from "react";
import { Button, Checkbox, ChoicePicker, CodeField, ExpressionField, Field, IconButton, Input, ModelPicker, Select, Stack, Switch, Text } from "../../src";
import { choices, credentials, previews, suggestions } from "./mock";
import { models } from "./show";
import type { FieldDef, Problem } from "./types";

/** What all fields of an opened step or trigger need. */
export const Around = createContext<{ problems: Problem[]; readOnly: boolean; previews: boolean }>({ problems: [], readOnly: false, previews: false });
export function useWrong(field: string) {
  const { problems } = useContext(Around);
  return problems.find((p) => p.field === field && p.stops)?.text;
}

interface WordsProps {
  label: string;
  /** Under which name problems and previews know it. */
  field?: string;
  value: string;
  onChange: (text: string) => void;
  hint?: string;
  lines?: "auto" | "several";
  font?: "sans" | "mono";
  required?: boolean;
  placeholder?: string;
}
/** A text that may contain `{{ .. }}`. */
export function Words({ field = "", lines = "auto", ...rest }: WordsProps) {
  const around = useContext(Around);
  const error = useWrong(field);
  return <ExpressionField {...rest} lines={lines} suggestions={suggestions} preview={around.previews && !error ? previews[field] : undefined} error={error} disabled={around.readOnly} />;
}
export function Code({ label, language, value, onChange, hint, height = "auto" }: { label: string; language: "javascript" | "json" | "shell"; value: string; onChange: (text: string) => void; hint?: string; height?: "auto" | "md" | "lg" }) {
  return <CodeField label={label} language={language} height={height} value={value} onChange={onChange} hint={hint} suggestions={suggestions} readOnly={useContext(Around).readOnly} />;
}
/** Any value as JSON. */
export function Json({ value, onChange, ...rest }: { label: string; value: unknown; onChange?: (value: unknown) => void; hint?: string; height?: "auto" | "md" }) {
  const [text, setText] = useState(() => (value === null || value === undefined ? "" : JSON.stringify(value, null, 2)));
  return (
    <Code
      {...rest}
      language="json"
      value={text}
      onChange={(t) => {
        setText(t);
        try {
          onChange?.(t.trim() ? JSON.parse(t) : null);
        } catch {
          // Not complete yet.
        }
      }}
    />
  );
}

const load = (what: string) => async (search: string) => (choices[what] ?? []).filter((c) => c.toLowerCase().includes(search.toLowerCase())).map((c) => ({ value: c, name: c }));
/** For the fields of an action that are chosen from a list. */
export const loadChoices = (field: string, search: string) => load(field)(search);
export function One({ label, what, value, onChange, hint, optional = false }: { label: string; what: string; value: string; onChange: (value: string) => void; hint?: string; optional?: boolean }) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id} hint={hint}>
      <ChoicePicker id={id} label={label} values={value ? [value] : []} onPick={(v) => onChange(v as string)} onClear={optional ? () => onChange("") : undefined} load={load(what)} disabled={useContext(Around).readOnly} />
    </Field>
  );
}
export function Several({ label, what, values, onChange, hint }: { label: string; what: string; values: string[]; onChange: (values: string[]) => void; hint?: string }) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id} hint={hint}>
      <ChoicePicker id={id} label={label} many values={values} onPick={(v, on) => onChange(on ? [...values, v as string] : values.filter((x) => x !== v))} load={load(what)} disabled={useContext(Around).readOnly} />
    </Field>
  );
}
export function Model({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  return (
    <Field label="Model">
      <ModelPicker groups={models} value={value} onChange={onChange} span="full" disabled={useContext(Around).readOnly} />
    </Field>
  );
}
export function CredentialSelect({ label = "Credential", plain = false, value, onChange, hint }: { label?: string; plain?: boolean; value: string; onChange: (name: string) => void; hint?: string }) {
  return (
    <Field label={label} hint={hint}>
      <Select value={value} disabled={useContext(Around).readOnly} onValueChange={onChange} options={[{ value: "", label: "None" }, ...credentials.filter((c) => plain || c.kind !== "plain").map((c) => ({ value: c.name, label: c.name }))]} />
    </Field>
  );
}
export function Check({ label, on, onChange }: { label: string; on: boolean; onChange?: (on: boolean) => void }) {
  const id = useId();
  const [ticked, setTicked] = useState(on);
  return (
    <Stack direction="row" gap="sm" align="center">
      <Checkbox id={id} checked={onChange ? on : ticked} disabled={useContext(Around).readOnly} onCheckedChange={(v) => (onChange ?? setTicked)(v === true)} />
      <Text as="span">
        <label htmlFor={id}>{label}</label>
      </Text>
    </Stack>
  );
}
export function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <Stack direction="row" gap="sm" align="center">
      <Switch aria-label={label} checked={on} disabled={useContext(Around).readOnly} onCheckedChange={onChange} />
      <Text>{label}</Text>
    </Stack>
  );
}
/** A time in the unit that fits. */
export function Lasts({ label, count, unit = "h", hint }: { label: string; count: number; unit?: string; hint?: string }) {
  const { readOnly } = useContext(Around);
  return (
    <Field label={label} hint={hint}>
      <Stack direction="row" gap="xs">
        <Input type="number" min={0} aria-label={label} defaultValue={count || ""} placeholder="None" disabled={readOnly} />
        <Select aria-label={`Unit of ${label.toLowerCase()}`} span="sm" defaultValue={unit} disabled={readOnly} options={[{ value: "s", label: "Seconds" }, { value: "min", label: "Minutes" }, { value: "h", label: "Hours" }, { value: "d", label: "Days" }]} />
      </Stack>
    </Field>
  );
}
export function AddOne({ children, onClick }: { children: string; onClick: () => void }) {
  return (
    <Button variant="dashed" size="sm" width="full" disabled={useContext(Around).readOnly} onClick={onClick}>
      <Plus /> {children}
    </Button>
  );
}

type Pairs = Record<string, string>;
/** Names with a value each, such as headers. `secret`: each value is a credential. */
export function PairList({ label, add, value, onChange, secret = false, hint }: { label: string; add: string; value: Pairs; onChange: (value: Pairs) => void; secret?: boolean; hint?: string }) {
  const { readOnly } = useContext(Around);
  const all = Object.entries(value);
  const set = (i: number, k: string, v: string) => onChange(Object.fromEntries(all.map((e, n) => (n === i ? [k, v] : e))));
  return (
    <Field label={label} role="group" aria-label={label} hint={hint}>
      <Stack gap="sm">
        {all.map(([k, v], i) => (
          <Stack key={i} direction="row" gap="xs" align="start">
            <Stack grow gap="xs">
              <Input aria-label={`Name ${i + 1}`} placeholder="Name" font="mono" value={k} disabled={readOnly} onChange={(e) => set(i, e.target.value, v)} />
              {secret ? <CredentialSelect plain value={v} onChange={(to) => set(i, k, to)} /> : <ExpressionField label={k || "Value"} labelHidden value={v} onChange={(to) => set(i, k, to)} suggestions={suggestions} disabled={readOnly} />}
            </Stack>
            <IconButton label={`Remove ${k || "this"}`} disabled={readOnly} onClick={() => onChange(Object.fromEntries(all.filter((_, n) => n !== i)))}>
              <X />
            </IconButton>
          </Stack>
        ))}
        <AddOne onClick={() => onChange({ ...value, "": "" })}>{add}</AddOne>
      </Stack>
    </Field>
  );
}

const KINDS = { string: "Text", number: "Number", boolean: "Yes or no", texts: "List of texts", enum: "One of", any: "Anything" };
/** Which fields an answer or an input has. */
export function FieldsEditor({ label, hint, value, onChange }: { label: string; hint: string; value: FieldDef[]; onChange: (value: FieldDef[]) => void }) {
  const { readOnly } = useContext(Around);
  const set = (i: number, c: Partial<FieldDef>) => onChange(value.map((f, n) => (n === i ? { ...f, ...c } : f)));
  return (
    <Field label={label} hint={hint} role="group" aria-label={label}>
      <Stack gap="md">
        {value.map((f, i) => (
          <Stack key={i} gap="xs">
            <Stack direction="row" gap="xs" align="center">
              <Input aria-label={`Name of field ${i + 1}`} placeholder="Name" font="mono" value={f.name} disabled={readOnly} onChange={(e) => set(i, { name: e.target.value })} />
              <Select aria-label={`Kind of ${f.name || "this field"}`} span="sm" value={f.kind} disabled={readOnly} onValueChange={(k) => set(i, { kind: k as FieldDef["kind"] })} options={Object.entries(KINDS).map(([v, l]) => ({ value: v, label: l }))} />
              <IconButton label={`Remove ${f.name || "this field"}`} disabled={readOnly} onClick={() => onChange(value.filter((_, n) => n !== i))}>
                <X />
              </IconButton>
            </Stack>
            {f.kind === "enum" ? <Input aria-label={`What ${f.name || "it"} can be`} placeholder="high, normal, low" defaultValue={f.options?.join(", ")} disabled={readOnly} /> : null}
            <Input aria-label={`What ${f.name || "this field"} is`} placeholder="What it is" value={f.about} disabled={readOnly} onChange={(e) => set(i, { about: e.target.value })} />
            <Check label="Always needed" on={f.needed} onChange={(needed) => set(i, { needed })} />
          </Stack>
        ))}
        <AddOne onClick={() => onChange([...value, { name: "", kind: "string", about: "", needed: true }])}>Add a field</AddOne>
      </Stack>
    </Field>
  );
}

