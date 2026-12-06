import { Braces, ListPlus, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

const input = "rounded-md border border-line bg-surface px-2 py-1.5 text-xs outline-none focus:border-accent";
export function SchemaDesigner({ value, onChange, label = "Output shape" }: { value: any; onChange: (schema: any) => void; label?: string }) {
  const [jsonMode, setJsonMode] = useState(false);
  const schema = value?.type ? value : { type: "object", properties: {}, required: [] };
  return (
    <section className="rounded-lg border border-line">
      <div className="flex items-center justify-between border-b border-line p-3">
        <div>
          <span className="text-xs font-medium">{label}</span>
          <p className="mt-0.5 text-[11px] text-ink-muted">Fields become variables for downstream nodes.</p>
        </div>
        <button
          type="button"
          className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] ${jsonMode ? "bg-stone" : "text-ink-muted"}`}
          onClick={() => setJsonMode((v) => !v)}
        >
          <Braces className="size-3" />
          JSON
        </button>
      </div>
      {jsonMode ? (
        <textarea
          className="min-h-48 w-full rounded-b-lg bg-surface p-3 font-mono text-xs outline-none"
          defaultValue={JSON.stringify(schema, null, 2)}
          onBlur={(e) => {
            try {
              onChange(JSON.parse(e.target.value));
              e.target.setCustomValidity("");
            } catch {
              e.target.setCustomValidity("Invalid JSON");
              e.target.reportValidity();
            }
          }}
        />
      ) : (
        <div className="p-2">
          <SchemaFields schema={schema} onChange={onChange} />
        </div>
      )}
    </section>
  );
}
function SchemaFields({ schema, onChange, depth = 0 }: { schema: any; onChange: (schema: any) => void; depth?: number }) {
  const properties = schema.properties ?? {},
    required = schema.required ?? [];
  const update = (next: any) => onChange({ ...schema, type: "object", ...next });
  const add = () => {
    let i = Object.keys(properties).length + 1,
      key = `field_${i}`;
    while (key in properties) key = `field_${++i}`;
    update({ properties: { ...properties, [key]: { type: "string", description: "" } } });
  };
  return (
    <div className={depth ? "ml-3 border-l border-line pl-2" : ""}>
      <div className="space-y-2">
        {Object.entries(properties).map(([key, raw]: [string, any]) => {
          const spec = raw ?? { type: "string" };
          const patch = (child: any) => update({ properties: { ...properties, [key]: child } });
          const rename = (next: string) => {
            if (!next || next === key || next in properties) return;
            const entries = Object.entries(properties).map(([k, v]) => [k === key ? next : k, v]);
            update({ properties: Object.fromEntries(entries), required: required.map((r: string) => (r === key ? next : r)) });
          };
          return (
            <div key={key} className="rounded-md bg-stone/35 p-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <input className={`${input} min-w-20 flex-1 font-mono`} defaultValue={key} onBlur={(e) => rename(e.target.value)} />
                <select
                  className={input}
                  value={spec.type ?? "string"}
                  onChange={(e) =>
                    patch(
                      e.target.value === "object"
                        ? { type: "object", properties: {}, required: [] }
                        : e.target.value === "array"
                          ? { type: "array", items: { type: "string" } }
                          : { type: e.target.value, description: spec.description },
                    )
                  }
                >
                  <option value="string">Text</option>
                  <option value="number">Number</option>
                  <option value="integer">Integer</option>
                  <option value="boolean">Boolean</option>
                  <option value="object">Object</option>
                  <option value="array">Array</option>
                  <option value="null">Null</option>
                </select>
                <label className="flex items-center gap-1 text-[11px] text-ink-muted">
                  <input
                    type="checkbox"
                    checked={required.includes(key)}
                    onChange={(e) => update({ required: e.target.checked ? [...required, key] : required.filter((r: string) => r !== key) })}
                  />
                  Required
                </label>
                <button
                  type="button"
                  className="rounded p-1.5 text-destructive hover:bg-destructive/10"
                  onClick={() => {
                    const next = { ...properties };
                    delete next[key];
                    update({ properties: next, required: required.filter((r: string) => r !== key) });
                  }}
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
              <input
                className={`${input} mt-1.5 w-full`}
                placeholder="Description (shown in variable picker)"
                value={spec.description ?? ""}
                onChange={(e) => patch({ ...spec, description: e.target.value })}
              />
              {spec.type === "object" && (
                <div className="mt-2">
                  <SchemaFields schema={spec} onChange={patch} depth={depth + 1} />
                </div>
              )}
              {spec.type === "array" && (
                <div className="mt-2 flex items-center gap-2 text-[11px] text-ink-muted">
                  <ListPlus className="size-3.5" />
                  Items
                  <select
                    className={input}
                    value={spec.items?.type ?? "string"}
                    onChange={(e) =>
                      patch({ ...spec, items: e.target.value === "object" ? { type: "object", properties: {}, required: [] } : { type: e.target.value } })
                    }
                  >
                    <option value="string">Text</option>
                    <option value="number">Number</option>
                    <option value="integer">Integer</option>
                    <option value="boolean">Boolean</option>
                    <option value="object">Object</option>
                  </select>
                </div>
              )}
              {spec.type === "array" && spec.items?.type === "object" && (
                <div className="mt-2">
                  <SchemaFields schema={spec.items} onChange={(items) => patch({ ...spec, items })} depth={depth + 1} />
                </div>
              )}
            </div>
          );
        })}
      </div>
      <button type="button" className="mt-2 flex items-center gap-1 rounded-md px-2 py-1.5 text-xs text-accent hover:bg-stone" onClick={add}>
        <Plus className="size-3.5" />
        Add field
      </button>
    </div>
  );
}
