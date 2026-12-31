import * as React from "react";
import { Braces, X } from "lucide-react";
import { Field } from "../field";
import { IconButton } from "../icon-button";
import { Input } from "../input";
import { Select } from "../select";
import { Switch } from "../switch";
import { cn } from "../utils";
import { ChoicePicker } from "./choice-picker";
import { CodeField } from "./code-field";
import type { ExpressionSuggestion } from "./expression";
import { ExpressionField, FieldName } from "./expression-field";
import type { JsonPart } from "./json";
import { errorsAt, fieldOf, fits, isObject, nameOf, numberFrom, pathOf, renamed, setAt, startOf, startOfCase, startOfItem, type JsonSchema, type SchemaControl, type SchemaError } from "./schema";
import { AddButton, Fields, type SchemaChoices } from "./schema-form";

export interface FormState {
  root: JsonSchema;
  errors: readonly SchemaError[];
  previews?: Readonly<Record<string, string>>;
  suggestions: readonly ExpressionSuggestion[];
  choices?: SchemaChoices;
  disabled: boolean;
  /** So many parts of a path are before the form. */
  start: number;
}
export const FormContext = React.createContext<FormState>({ root: {}, errors: [], suggestions: [], disabled: false, start: 0 });

interface ValueProps {
  name: string;
  schema: JsonSchema | boolean;
  required?: boolean;
  parts: readonly JsonPart[];
  value: unknown;
  /** `undefined` takes it away. */
  onChange: (value: unknown) => void;
  /** In a list or a map: the name is only for screen readers. */
  bare?: boolean;
}
interface ControlProps {
  id: string;
  label: string;
  value: unknown;
  onChange: (value: unknown) => void;
  /** Takes it away, or makes it `null`. Undefined: something has to be there. */
  clear?: () => void;
  parts: readonly JsonPart[];
  schema: JsonSchema;
  invalid: boolean;
}

/** One value with its name, what it is about, and what is wrong with it. */
export function SchemaValue({ name, schema, required = false, parts, value, onChange, bare = false }: ValueProps) {
  const { root, errors, previews, suggestions, choices, disabled, start } = React.useContext(FormContext);
  const id = React.useId();
  const field = React.useMemo(() => fieldOf(schema, root), [schema, root]);
  const { control, schema: s, empty } = field;
  const label = s.title ?? nameOf(name);
  const path = pathOf(parts);
  const chosen = parts.slice(start).filter((p) => typeof p === "string").join(".");
  const load = choices?.fields.includes(chosen) ? (search: string) => choices.load(chosen, search) : undefined;
  const one = load && control.kind !== "list" && control.kind !== "object" && control.kind !== "map";
  const dated = control.kind === "text" && (control.format === "date" || control.format === "date-time" || control.format === "time");
  const text = control.kind === "text" && !one && !dated;

  // Whether it is written as a text with `{{ .. }}`. Of course for those that are texts.
  const [chose, setChose] = React.useState<boolean>();
  const odd = one || dated ? typeof value === "string" && (value.includes("{{") || (dated && !inputDate(value, control.format!))) : !fits(control, value);
  const written = text || odd || (chose ?? (control.kind === "json" && control.texts && value === undefined));
  const before = React.useRef<unknown>(undefined);
  const turn = () => {
    if (!written) before.current = value;
    else if (typeof value === "string" || value === undefined) onChange(before.current ?? (required ? startOf(s, root) : undefined));
    setChose(!written);
  };
  const clear = required ? (empty ? () => onChange(null) : undefined) : () => onChange(undefined);

  const boxed = !written && (control.kind === "object" || control.kind === "cases" || control.kind === "map" || (control.kind === "list" && !load));
  const wrong = errorsAt(errors, path, !boxed || value == null);
  const error = wrong.filter((e) => !e.hint).map((e) => e.text).join(" ") || undefined;
  const notes = wrong.filter((e) => e.hint).map((e) => e.text).join(" ");
  const about = [s.description, notes].filter(Boolean).join(" ");
  const hint = about || undefined;
  const toggle = text ? null : (
    <IconButton size="sm" variant="ghost" active={written} aria-pressed={written} disabled={disabled} label={`${control.kind === "json" && control.texts ? "Write it as a text" : "Use an expression"}: ${label}`} onClick={turn}>
      <Braces />
    </IconButton>
  );

  if (written) {
    return (
      <ExpressionFieldRow bare={bare} toggle={toggle}>
        <ExpressionField
          label={label}
          labelHidden={bare}
          required={required}
          lines="auto"
          value={value === undefined || value === null ? "" : typeof value === "string" ? value : JSON.stringify(value)}
          onChange={(t) => (t === "" && clear ? clear() : onChange(t))}
          suggestions={suggestions}
          preview={previews?.[path]}
          error={error}
          hint={hint}
          disabled={disabled}
          placeholder={text ? undefined : "{{ .. }}"}
          action={bare ? undefined : toggle}
        />
      </ExpressionFieldRow>
    );
  }
  const props: ControlProps = { id, label, value, onChange, clear, parts, schema: s, invalid: !!error };
  const shown = one ? (
    <ChoicePicker id={id} label={label} values={value === undefined || value === null || value === "" ? [] : [value]} onPick={onChange} onClear={clear} load={load} disabled={disabled} invalid={!!error} />
  ) : load && control.kind === "list" ? (
    <ChoicePicker id={id} label={label} many values={Array.isArray(value) ? value : []} onPick={(v, on) => {
      const others = (Array.isArray(value) ? value : []).filter((x) => JSON.stringify(x) !== JSON.stringify(v));
      const next = on ? [...others, v] : others;
      if (next.length || !clear) onChange(next);
      else clear();
    }} load={load} disabled={disabled} invalid={!!error} />
  ) : (
    <Control control={control} {...props} />
  );
  if (bare) {
    return (
      <div className="grid min-w-0 flex-1 gap-1">
        <div className="flex min-w-0 items-start gap-1">
          <div className="min-w-0 flex-1">{shown}</div>
          {toggle}
        </div>
        {error ? <p role="alert" className="leading-5 typ-danger [overflow-wrap:anywhere]">{error}</p> : hint ? <p className="leading-5 typ-hint">{hint}</p> : null}
      </div>
    );
  }
  return (
    <Field role={boxed ? "group" : undefined} aria-label={boxed ? label : undefined} label={<FieldName name={label} required={required} />} htmlFor={boxed ? undefined : id} action={toggle} error={error} hint={boxed ? undefined : hint}>
      {boxed && hint ? <p className="leading-5 typ-hint">{hint}</p> : null}
      {shown}
    </Field>
  );
}
function ExpressionFieldRow({ bare, toggle, children }: { bare: boolean; toggle: React.ReactNode; children: React.ReactNode }) {
  if (!bare) return children;
  return (
    <div className="flex min-w-0 flex-1 items-start gap-1">
      {children}
      {toggle ? <span role="presentation" className="flex h-8 items-center">{toggle}</span> : null}
    </div>
  );
}

function Control({ control: c, ...p }: ControlProps & { control: SchemaControl }) {
  switch (c.kind) {
    case "text":
      return <DateControl {...p} format={c.format!} />;
    case "number":
      return <NumberControl {...p} control={c} />;
    case "yesno":
      return <YesNo {...p} />;
    case "pick":
      return <Pick {...p} options={c.options} />;
    case "cases":
      return <Cases {...p} control={c} />;
    case "object":
      return <Optional {...p}>{(v) => <Fields schema={p.schema} rest={c.rest} value={v} onChange={p.onChange} parts={p.parts} />}</Optional>;
    case "map":
      return <Box><MapControl label={p.label} item={c.value} value={isObject(p.value) ? p.value : {}} parts={p.parts} onChange={(v) => (Object.keys(v).length || !p.clear ? p.onChange(v) : p.clear())} /></Box>;
    case "list":
      return <List {...p} item={c.item} />;
    case "json":
      return <JsonControl {...p} />;
  }
}
const Box = ({ children }: { children: React.ReactNode }) => <div className="flex min-w-0 flex-col gap-3 border-l-2 border-outline pl-3 empty:hidden">{children}</div>;

/** What a date field wants, in the time of who looks. Undefined: it cannot show this. */
function inputDate(v: string, format: string): string | undefined {
  if (!v) return "";
  if (format === "time") return /^\d\d:\d\d(:\d\d)?$/.test(v) ? v : undefined;
  if (format === "date") return /^\d{4}-\d\d-\d\d$/.test(v) ? v : undefined;
  const d = new Date(v);
  if (!/^\d{4}-\d\d-\d\dT/.test(v) || Number.isNaN(d.getTime())) return undefined;
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
function DateControl({ id, label, value, onChange, clear, invalid, format }: ControlProps & { format: string }) {
  const { disabled } = React.useContext(FormContext);
  const moment = format === "date-time";
  return (
    <Input
      id={id}
      aria-label={label}
      aria-invalid={invalid}
      type={moment ? "datetime-local" : format}
      disabled={disabled}
      value={inputDate(typeof value === "string" ? value : "", format) ?? ""}
      onChange={(e) => {
        const t = e.target.value;
        if (!t) return clear ? clear() : onChange("");
        onChange(moment ? new Date(t).toISOString().replace(/\.000Z$/, "Z") : t);
      }}
    />
  );
}
function NumberControl({ id, label, value, onChange, clear, invalid, control }: ControlProps & { control: Extract<SchemaControl, { kind: "number" }> }) {
  const { disabled } = React.useContext(FormContext);
  const given = value === undefined || value === null ? "" : String(value);
  const [text, setText] = React.useState(given);
  // `1.` is the same as `1`, but somebody is still writing.
  const shown = String(numberFrom(text, control)) === given || text === given ? text : given;
  const read = shown.trim() ? numberFrom(shown, control) : undefined;
  return (
    <div className="grid gap-1">
      <Input
        id={id}
        aria-label={label}
        aria-invalid={invalid || typeof read === "string"}
        inputMode={control.whole ? "numeric" : "decimal"}
        numeric
        disabled={disabled}
        value={shown}
        onChange={(e) => {
          const t = e.target.value;
          setText(t);
          if (!t.trim()) return clear ? clear() : onChange(undefined);
          const n = numberFrom(t, control);
          // What is no number is kept as it was written, so that nothing disappears.
          onChange(typeof n === "number" ? n : t);
        }}
      />
      {typeof read === "string" && !invalid ? <p role="alert" className="leading-5 typ-danger">{read}</p> : null}
    </div>
  );
}
function YesNo({ id, label, value, onChange, clear, invalid, schema }: ControlProps) {
  const { disabled } = React.useContext(FormContext);
  const usual = typeof schema.default === "boolean" ? schema.default : undefined;
  if (typeof value === "boolean" ? !clear || usual !== undefined : usual !== undefined) {
    return <span role="presentation" className="flex h-8 items-center"><Switch id={id} aria-label={label} aria-invalid={invalid} disabled={disabled} checked={(value as boolean | undefined) ?? usual ?? false} onCheckedChange={onChange} /></span>;
  }
  return <Pick {...{ id, label, value, onChange, clear, invalid, schema }} parts={[]} options={[{ value: true, name: "Yes" }, { value: false, name: "No" }]} />;
}
function Pick({ id, label, value, onChange, clear, invalid, options, schema }: ControlProps & { options: readonly { value: unknown; name: string; about?: string }[] }) {
  const { disabled } = React.useContext(FormContext);
  const at = options.findIndex((o) => o.value === (value ?? schema.default));
  return (
    <Select
      id={id}
      aria-label={label}
      aria-invalid={invalid}
      disabled={disabled}
      searchable={options.length > 12}
      placeholder={clear ? "Not set" : "Choose"}
      value={at < 0 ? undefined : String(at)}
      onValueChange={(i) => (i === "none" ? clear?.() : onChange(options[Number(i)]!.value))}
      options={[...(clear ? [{ value: "none", label: "Not set" }] : []), ...options.map((o, i) => ({ value: String(i), label: o.name, description: o.about }))]}
    />
  );
}
function Cases({ control: c, ...p }: ControlProps & { control: Extract<SchemaControl, { kind: "cases" }> }) {
  const { root } = React.useContext(FormContext);
  const now = isObject(p.value) ? p.value : {};
  const chosen = c.cases.find((x) => x.value === now[c.tag]);
  return (
    <div className="grid min-w-0 gap-3">
      <Pick {...p} schema={{}} value={chosen?.value} options={c.cases} onChange={(v) => p.onChange(startOfCase(c, c.cases.find((x) => x.value === v)!, p.value, root))} />
      {chosen && Object.keys(chosen.schema.properties ?? {}).length ? <Box><Fields key={chosen.value} schema={chosen.schema} value={now} tag={c.tag} onChange={p.onChange} parts={p.parts} /></Box> : null}
    </div>
  );
}
/** An object that does not have to be there. */
function Optional({ value, onChange, clear, label, schema, children }: ControlProps & { children: (value: Record<string, unknown>) => React.ReactNode }) {
  const { root, disabled } = React.useContext(FormContext);
  if (!isObject(value) && clear) return <AddButton disabled={disabled} onPress={() => onChange(startOf({ ...schema, default: undefined }, root) ?? {})}>Add {label.toLowerCase()}</AddButton>;
  return (
    <Box>
      {children(isObject(value) ? value : {})}
      {clear ? <Leave label={label} onPress={clear} /> : null}
    </Box>
  );
}
function Leave({ label, onPress }: { label: string; onPress: () => void }) {
  const { disabled } = React.useContext(FormContext);
  return (
    <button type="button" disabled={disabled} onClick={onPress} className="typ-chip self-start rounded-sm leading-5 underline underline-offset-2 outline-none focus-visible:outline-2 focus-visible:outline-ion-deep disabled:opacity-45">
      Leave out {label.toLowerCase()}
    </button>
  );
}

function List({ item, value, onChange, clear, parts, label, schema }: ControlProps & { item: JsonSchema }) {
  const { root, disabled } = React.useContext(FormContext);
  const all = Array.isArray(value) ? value : [];
  // So that what somebody writes stays with its entry when one before it goes away.
  const ids = React.useRef<number[]>([]);
  const last = React.useRef(0);
  while (ids.current.length < all.length) ids.current.push(last.current++);
  ids.current.length = all.length;
  const large = ["object", "cases", "map", "list"].includes(fieldOf(item, root).control.kind);
  const full = schema.maxItems !== undefined && all.length >= schema.maxItems;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {all.length ? (
        <ol className="flex min-w-0 flex-col gap-2">
          {all.map((v, i) => (
            <li key={ids.current[i]} className={cn("flex min-w-0 items-start gap-1", large && "rounded-sm border border-outline p-2.5")}>
              <SchemaValue name={`${label} ${i + 1}`} schema={item} required bare parts={[...parts, i]} value={v} onChange={(x) => onChange(setAt(all, [i], x === undefined ? null : x))} />
              <span className={cn("flex items-center", !large && "h-8")}>
                <IconButton size="sm" variant="danger" disabled={disabled} label={`Remove ${label.toLowerCase()} ${i + 1}`} onClick={() => (ids.current.splice(i, 1), onChange(all.filter((_, j) => j !== i)))}><X /></IconButton>
              </span>
            </li>
          ))}
        </ol>
      ) : null}
      <span role="presentation" className="flex flex-wrap items-center gap-3">
        {full ? null : <AddButton disabled={disabled} onPress={() => onChange([...all, startOfItem(item, root)])}>Add</AddButton>}
        {Array.isArray(value) && !all.length && clear ? <span className="typ-caption flex items-center gap-2 ">An empty list <Leave label={label} onPress={clear} /></span> : null}
      </span>
    </div>
  );
}

export interface MapControlProps {
  label: string;
  item: JsonSchema;
  value: Record<string, unknown>;
  /** Only these. */
  keys?: readonly string[];
  parts: readonly JsonPart[];
  onChange: (value: Record<string, unknown>) => void;
}
/** Names with values, such as the headers of a request. */
export function MapControl({ label, item, value, keys = Object.keys(value), parts, onChange }: MapControlProps) {
  const { root, disabled } = React.useContext(FormContext);
  const box = React.useRef<HTMLUListElement>(null);
  const added = React.useRef(false);
  const add = () => {
    let n = "";
    for (let i = 1; Object.hasOwn(value, n); i++) n = `name_${i}`;
    added.current = true;
    onChange({ ...value, [n]: startOfItem(item, root) });
  };
  // As soon as it is there. Later it could take the keyboard away from a field that somebody already writes in.
  React.useLayoutEffect(() => {
    if (added.current) box.current?.querySelector<HTMLElement>("li:last-child input")?.focus();
    added.current = false;
  }, [keys.length]);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {keys.length ? (
        <ul ref={box} aria-label={label} className="flex min-w-0 flex-col gap-3 @md:gap-2">
          {keys.map((k, i) => (
            // By place, as the name changes while it is written.
            <li key={i} className="flex min-w-0 items-start gap-1">
              <div className="grid min-w-0 flex-1 gap-1 @md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] @md:gap-2">
                <NameInput name={k} label={`Name ${i + 1} of ${label}`} disabled={disabled} onRename={(to) => {
                  const next = renamed(value, k, to);
                  if (next) onChange(next);
                  return !!next;
                }} />
                <SchemaValue name={k || "Value"} schema={item} required bare parts={[...parts, k]} value={value[k]} onChange={(v) => onChange({ ...value, [k]: v === undefined ? null : v })} />
              </div>
              <span role="presentation" className="flex h-8 items-center"><IconButton size="sm" variant="danger" disabled={disabled} label={`Remove ${k || "this"}`} onClick={() => onChange(setAt(value, [k], undefined) as Record<string, unknown>)}><X /></IconButton></span>
            </li>
          ))}
        </ul>
      ) : null}
      <AddButton disabled={disabled} onPress={add}>Add</AddButton>
    </div>
  );
}
function NameInput({ name, label, disabled, onRename }: { name: string; label: string; disabled: boolean; onRename: (to: string) => boolean }) {
  const [text, setText] = React.useState(name);
  const [twice, setTwice] = React.useState(false);
  React.useEffect(() => (setText(name), setTwice(false)), [name]);
  return (
    <div className="grid min-w-0 content-start gap-1">
      <Input font="mono" aria-label={label} aria-invalid={twice} placeholder="Name" disabled={disabled} value={text} onChange={(e) => (setText(e.target.value), setTwice(!onRename(e.target.value)))} />
      {twice ? <p role="alert" className="leading-5 typ-danger">There is one with this name.</p> : null}
    </div>
  );
}

/** For everything that has no control of its own. */
function JsonControl({ label, value, onChange, clear }: ControlProps) {
  const { suggestions, disabled } = React.useContext(FormContext);
  const [text, setText] = React.useState(() => (value === undefined ? "" : JSON.stringify(value, null, 2)));
  const [error, setError] = React.useState<string>();
  const sent = React.useRef<string | undefined>(JSON.stringify(value));
  // Somebody else has changed it.
  React.useEffect(() => {
    if (JSON.stringify(value) === sent.current) return;
    sent.current = JSON.stringify(value);
    setText(value === undefined ? "" : JSON.stringify(value, null, 2));
    setError(undefined);
  }, [value]);
  return (
    <CodeField
      label={label}
      labelHidden
      language="json"
      height="auto"
      readOnly={disabled}
      value={text}
      suggestions={suggestions}
      error={error}
      onChange={(t) => {
        setText(t);
        if (!t.trim() && clear) {
          setError(undefined);
          sent.current = undefined;
          return clear();
        }
        try {
          const v: unknown = JSON.parse(t);
          sent.current = JSON.stringify(v);
          setError(undefined);
          onChange(v);
        } catch {
          setError(/(^|[^"\w}])\s*\{\{/.test(t) ? 'This is not JSON yet, and not saved. Expressions need quotes: "{{ .. }}".' : "This is not JSON yet, and not saved.");
        }
      }}
    />
  );
}
