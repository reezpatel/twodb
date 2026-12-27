import * as React from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "../button";
import { Disclosure } from "../disclosure";
import type { SchemaChoice } from "./choice-picker";
import type { ExpressionSuggestion } from "./expression";
import type { JsonPart } from "./json";
import { entriesOf, errorsAt, fieldOf, isObject, pathOf, setAt, type JsonSchema, type SchemaEntry, type SchemaError } from "./schema";
import { FormContext, MapControl, SchemaValue } from "./schema-fields";

export interface SchemaChoices {
  /** Which fields have a list, by name. In a nested object: `person.team`. */
  fields: readonly string[];
  load: (field: string, search: string) => Promise<readonly SchemaChoice[]>;
}
export interface SchemaFormProps {
  schema: JsonSchema | boolean;
  value: unknown;
  /** The whole value. What the form does not know stays in it. */
  onChange: (value: unknown) => void;
  /** Where the value is, such as `input`. Paths of `errors` and `previews` begin with it. */
  path?: string;
  errors?: readonly SchemaError[];
  /** What expressions give, by path. */
  previews?: Readonly<Record<string, string>>;
  suggestions?: readonly ExpressionSuggestion[];
  choices?: SchemaChoices;
  /** Fields that are not shown. */
  hidden?: readonly string[];
  /** `folded`: those that are not needed and empty at the start are behind one line. */
  optional?: "shown" | "folded";
  disabled?: boolean;
}
const NONE: never[] = [];

/** A form for a value that a JSON Schema describes. Each value can be an expression instead. */
export function SchemaForm({ schema, value, onChange, path = "", errors = NONE, previews, suggestions = NONE, choices, hidden = NONE, optional = "shown", disabled = false }: SchemaFormProps) {
  const root = typeof schema === "object" ? schema : {};
  const parts = React.useMemo<JsonPart[]>(() => (path ? [path] : []), [path]);
  const context = React.useMemo(() => ({ root, errors, previews, suggestions, choices, disabled, start: parts.length }), [root, errors, previews, suggestions, choices, disabled, parts]);
  const field = React.useMemo(() => fieldOf(root, root), [root]);
  const plain = field.control.kind === "object" && (value === undefined || value === null || isObject(value));
  return (
    <FormContext.Provider value={context}>
      <div data-slot="schema-form" className="@container flex min-w-0 flex-col gap-4 font-sans text-[13px] text-ink">
        {plain ? (
          <Fields schema={field.schema} rest={field.control.kind === "object" ? field.control.rest : undefined} value={isObject(value) ? value : {}} onChange={onChange} parts={parts} hidden={hidden} folded={optional === "folded"} top />
        ) : (
          <SchemaValue name={path || "Value"} schema={root} required parts={parts} value={value} onChange={onChange} />
        )}
      </div>
    </FormContext.Provider>
  );
}

interface FieldsProps {
  schema: JsonSchema;
  rest?: JsonSchema;
  value: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
  parts: readonly JsonPart[];
  hidden?: readonly string[];
  folded?: boolean;
  /** The tag of a case, which is chosen above. */
  tag?: string;
  top?: boolean;
}
/** The fields of an object. */
export function Fields({ schema, rest, value, onChange, parts, hidden = NONE, folded = false, tag, top }: FieldsProps) {
  const { errors, disabled } = React.useContext(FormContext);
  const all = entriesOf(schema).filter((e) => !hidden.includes(e.key));
  const known = new Set([...Object.keys(schema.properties ?? {}), ...(tag ? [tag] : [])]);
  const others = Object.keys(value).filter((k) => !known.has(k));
  const wrong = (e: SchemaEntry) => errorsAt(errors, pathOf([...parts, e.key]), true).length > 0;
  // Decided once, so that no field moves away while somebody writes in it.
  const [early] = React.useState(() => new Set(all.filter((e) => e.required || !folded || value[e.key] != null).map((e) => e.key)));
  const [first, more] = [all.filter((e) => e.required || early.has(e.key) || wrong(e)), all.filter((e) => !(e.required || early.has(e.key) || wrong(e)))];
  const own = pathOf(parts);
  const lost = top ? errors.filter((e) => e.path === own || (errorsAt([e], own, true).length > 0 && !all.some((x) => errorsAt([e], pathOf([...parts, x.key]), true).length) && !rest)) : [];
  const show = (e: SchemaEntry) => (
    <SchemaValue key={e.key} name={e.key} schema={e.schema} required={e.required} parts={[...parts, e.key]} value={value[e.key]} onChange={(v) => onChange(setAt(value, [e.key], v) as Record<string, unknown>)} />
  );
  return (
    <>
      {lost.length ? (
        <ul role="alert" className="flex flex-col gap-1 leading-5 text-destructive">
          {lost.map((e, i) => <li key={i} className="[overflow-wrap:anywhere]">{e.path === own ? e.text : `${e.path}: ${e.text}`}</li>)}
        </ul>
      ) : null}
      {first.map(show)}
      {more.length ? (
        first.length ? <Disclosure label={more.length === 1 ? "1 more field" : `${more.length} more fields`}><div className="flex min-w-0 flex-col gap-4">{more.map(show)}</div></Disclosure> : more.map(show)
      ) : null}
      {!all.length && !others.length && !rest ? <p className="text-ink-muted">{top ? "It needs nothing." : "No fields."}</p> : null}
      {rest ? (
        <MapControl
          label="Other fields"
          item={rest}
          keys={others}
          value={value}
          parts={parts}
          onChange={onChange}
        />
      ) : others.length ? (
        <ul aria-label="Fields that are not known" className="flex flex-col gap-1 border-t border-outline pt-3">
          {others.map((k) => (
            <li key={k} className="flex min-w-0 items-center gap-2 text-ink-muted">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]"><span className="font-mono text-xs text-ink">{k}</span> is not known here. It is kept.</span>
              <Button type="button" size="xs" variant="outline" disabled={disabled} aria-label={`Remove ${k}`} onClick={() => onChange(setAt(value, [k], undefined) as Record<string, unknown>)}>
                <Trash2 className="size-3" /> Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}
export function AddButton({ children, onPress, disabled }: { children: React.ReactNode; onPress: () => void; disabled?: boolean }) {
  return (
    <span className="flex">
      <Button type="button" size="xs" variant="dashed" disabled={disabled} onClick={onPress}>
        <Plus className="size-3" /> {children}
      </Button>
    </span>
  );
}
