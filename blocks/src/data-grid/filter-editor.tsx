import * as React from "react";
import { Plus, Trash2, X } from "lucide-react";
import { Button } from "../button";
import { IconButton } from "../icon-button";
import { Select } from "../select";

export interface FilterCondition<V> {
  field: string;
  how: string;
  value?: V;
}
export interface FilterGroup<V> {
  /** All of them, or any. */
  all: boolean;
  parts: (FilterCondition<V> | FilterGroup<V>)[];
}
export interface FilterField {
  id: string;
  name: string;
  icon?: React.ReactNode;
  hows: { id: string; name: string }[];
}
export interface FilterEditorProps<V> {
  fields: readonly FilterField[];
  value: FilterGroup<V>;
  onChange: (next: FilterGroup<V>) => void;
  /** A new condition, for the first field or another one. */
  start: (field: string) => FilterCondition<V>;
  /** The same condition with another `how`, as the value may need another form. */
  withHow: (c: FilterCondition<V>, how: string) => FilterCondition<V>;
  /** Where the value is chosen, or nothing if there is none. */
  valueOf: (c: FilterCondition<V>, onChange: (value: V | undefined) => void) => React.ReactNode;
  /** Groups in groups. */
  deepest?: number;
}
export const isGroup = <V,>(p: FilterCondition<V> | FilterGroup<V>): p is FilterGroup<V> => "parts" in p;

/** Conditions with "and" and "or", and groups of them. */
export function FilterEditor<V>({ deepest = 2, ...props }: FilterEditorProps<V>) {
  return (
    <div data-slot="filter-editor" className="typ-body flex w-full min-w-0 flex-col gap-2 ">
      <Group {...props} depth={1} deepest={deepest} />
    </div>
  );
}
function Group<V>(props: FilterEditorProps<V> & { depth: number; deepest: number; onRemove?: () => void }) {
  const { fields, value, onChange, start, withHow, valueOf, depth, deepest, onRemove } = props;
  const put = (i: number, part?: FilterCondition<V> | FilterGroup<V>) => onChange({ ...value, parts: part ? value.parts.with(i, part) : value.parts.toSpliced(i, 1) });
  const first = fields[0];
  return (
    <div role="group" aria-label={depth === 1 ? "Conditions" : "Group of conditions"} className={depth === 1 ? "flex flex-col gap-2" : "flex min-w-0 flex-1 flex-col gap-2 rounded-md border border-outline bg-ink/[0.03] p-2"}>
      {value.parts.length > 1 || depth > 1 ? (
        <div className="flex items-center gap-2">
          <Select aria-label="How many have to be true" size="sm" span="sm" value={value.all ? "all" : "any"} onValueChange={(v) => onChange({ ...value, all: v === "all" })} options={[{ value: "all", label: "All of these" }, { value: "any", label: "Any of these" }]} />
          {onRemove ? <span role="presentation" className="ml-auto"><IconButton label="Remove the group" onClick={onRemove}><Trash2 /></IconButton></span> : null}
        </div>
      ) : null}
      {value.parts.map((p, i) => {
        if (isGroup(p)) return <Group key={i} {...props} value={p} onChange={(g) => put(i, g)} depth={depth + 1} onRemove={() => put(i)} />;
        const field = fields.find((f) => f.id === p.field);
        const control = field && valueOf(p, (v) => put(i, { ...p, value: v }));
        return (
          <div key={i} role="group" aria-label={`Condition ${i + 1}`} className="flex min-w-0 flex-wrap items-center gap-1.5">
            <Select aria-label="Property" size="sm" span="sm" searchable={fields.length > 10} value={p.field} onValueChange={(f) => put(i, start(f))} options={fields.map((f) => ({ value: f.id, label: f.name, icon: f.icon }))} />
            <Select aria-label="Condition" size="sm" span="sm" value={p.how} onValueChange={(h) => put(i, withHow(p, h))} options={(field?.hows ?? []).map((h) => ({ value: h.id, label: h.name }))} />
            {control ? <span role="presentation" className="flex min-w-0 flex-1 basis-40 items-center gap-1.5">{control}</span> : <span role="presentation" className="flex-1" />}
            <IconButton label={`Remove condition ${i + 1}`} onClick={() => put(i)}><X /></IconButton>
          </div>
        );
      })}
      <div className="flex flex-wrap gap-1.5">
        <Button type="button" size="compact" variant="quiet" disabled={!first} onClick={() => onChange({ ...value, parts: [...value.parts, start(first!.id)] })}><Plus /> Add condition</Button>
        {depth < deepest ? <Button type="button" size="compact" variant="quiet" disabled={!first} onClick={() => onChange({ ...value, parts: [...value.parts, { all: false, parts: [start(first!.id)] }] })}><Plus /> Add group</Button> : null}
      </div>
    </div>
  );
}
