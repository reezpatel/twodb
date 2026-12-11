import { Braces, ListPlus, Plus, Trash2 } from "lucide-react";
import * as React from "react";
import { Button } from "../ui/button/button";
import { Checkbox } from "../ui/form/checkbox";
import { Input } from "../ui/form/input";
import { Label } from "../ui/form/label";
import { IconButton } from "../ui/icon-button/icon-button";
import { JsonEditor } from "../ui/json/json-editor";
import { Select } from "../ui/select/select";

/** Minimal JSON-schema shape the designer edits. */
export interface SchemaNode {
  type?: string;
  description?: string;
  properties?: Record<string, SchemaNode>;
  required?: string[];
  items?: SchemaNode;
}

const TYPES = [
  ["string", "Text"],
  ["number", "Number"],
  ["integer", "Integer"],
  ["boolean", "Boolean"],
  ["object", "Object"],
  ["array", "Array"],
  ["null", "Null"],
] as const;

function TypeSelect({ value, onChange, withNull = true }: { value: string; onChange: (v: string) => void; withNull?: boolean }) {
  return (
    <div className="w-28">
      <Select size="sm" value={value} onChange={(e) => onChange(e.target.value)}>
        {TYPES.filter(([v]) => (withNull ? true : v !== "null" && v !== "array")).map(([v, label]) => (
          <option key={v} value={v}>
            {label}
          </option>
        ))}
      </Select>
    </div>
  );
}

function SchemaFields({ schema, onChange, depth = 0 }: { schema: SchemaNode; onChange: (s: SchemaNode) => void; depth?: number }) {
  const properties = schema.properties ?? {};
  const required = schema.required ?? [];
  const update = (next: Partial<SchemaNode>) => onChange({ ...schema, type: "object", ...next });
  const add = () => {
    let i = Object.keys(properties).length + 1;
    let key = `field_${i}`;
    while (key in properties) key = `field_${++i}`;
    update({ properties: { ...properties, [key]: { type: "string", description: "" } } });
  };
  return (
    <div className={depth ? "ml-3 border-l border-outline pl-2" : ""}>
      <div className="grid gap-2">
        {Object.entries(properties).map(([key, raw]) => {
          const spec: SchemaNode = raw ?? { type: "string" };
          const patch = (child: SchemaNode) => update({ properties: { ...properties, [key]: child } });
          const rename = (next: string) => {
            if (!next || next === key || next in properties) return;
            const entries = Object.entries(properties).map(([k, v]) => [k === key ? next : k, v] as const);
            update({ properties: Object.fromEntries(entries), required: required.map((r) => (r === key ? next : r)) });
          };
          return (
            <div key={key} className="rounded-md bg-stone p-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="min-w-20 flex-1">
                  <Input size="sm" font="mono" defaultValue={key} aria-label="Field name" onBlur={(e) => rename(e.target.value)} />
                </div>
                <TypeSelect
                  value={spec.type ?? "string"}
                  onChange={(t) =>
                    patch(
                      t === "object" ? { type: "object", properties: {}, required: [] } : t === "array" ? { type: "array", items: { type: "string" } } : { type: t, description: spec.description },
                    )
                  }
                />
                <div className="flex items-center gap-1">
                  <Checkbox
                    id={`req-${depth}-${key}`}
                    checked={required.includes(key)}
                    onCheckedChange={(c) => update({ required: c === true ? [...required, key] : required.filter((r) => r !== key) })}
                  />
                  <Label htmlFor={`req-${depth}-${key}`} className="text-[11px] text-ink-muted">
                    Required
                  </Label>
                </div>
                <IconButton
                  label="Remove field"
                  variant="danger"
                  size="sm"
                  onClick={() => {
                    const next = { ...properties };
                    delete next[key];
                    update({ properties: next, required: required.filter((r) => r !== key) });
                  }}
                >
                  <Trash2 />
                </IconButton>
              </div>
              <Input className="mt-1.5" size="sm" placeholder="Description (shown in variable picker)" value={spec.description ?? ""} onChange={(e) => patch({ ...spec, description: e.target.value })} />
              {spec.type === "object" ? (
                <div className="mt-2">
                  <SchemaFields schema={spec} onChange={patch} depth={depth + 1} />
                </div>
              ) : null}
              {spec.type === "array" ? (
                <div className="mt-2 flex items-center gap-2 text-[11px] text-ink-muted">
                  <ListPlus className="size-3.5" />
                  Items
                  <TypeSelect
                    withNull={false}
                    value={spec.items?.type ?? "string"}
                    onChange={(t) => patch({ ...spec, items: t === "object" ? { type: "object", properties: {}, required: [] } : { type: t } })}
                  />
                </div>
              ) : null}
              {spec.type === "array" && spec.items?.type === "object" ? (
                <div className="mt-2">
                  <SchemaFields schema={spec.items} onChange={(items) => patch({ ...spec, items })} depth={depth + 1} />
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      <Button type="button" variant="ghost" size="sm" className="mt-2" onClick={add}>
        <Plus /> Add field
      </Button>
    </div>
  );
}

export interface SchemaDesignerProps {
  value: SchemaNode | undefined;
  onChange: (schema: SchemaNode) => void;
  label?: string;
}

/** Visual JSON-schema editor with a raw-JSON toggle. */
function SchemaDesigner({ value, onChange, label = "Output shape" }: SchemaDesignerProps) {
  const [jsonMode, setJsonMode] = React.useState(false);
  const schema: SchemaNode = value?.type ? value : { type: "object", properties: {}, required: [] };
  return (
    <section data-slot="schema-designer" className="rounded-lg border border-outline">
      <div className="flex items-center justify-between border-b border-outline p-3">
        <div>
          <span className="text-xs font-medium text-ink">{label}</span>
          <p className="mt-0.5 text-[11px] text-ink-muted">Fields become variables for downstream nodes.</p>
        </div>
        <Button type="button" size="sm" variant={jsonMode ? "secondary" : "ghost"} onClick={() => setJsonMode((v) => !v)}>
          <Braces /> JSON
        </Button>
      </div>
      {jsonMode ? <JsonEditor height="md" value={schema} onChange={onChange} className="rounded-t-none border-0" /> : (
        <div className="p-2">
          <SchemaFields schema={schema} onChange={onChange} />
        </div>
      )}
    </section>
  );
}

export { SchemaDesigner };
