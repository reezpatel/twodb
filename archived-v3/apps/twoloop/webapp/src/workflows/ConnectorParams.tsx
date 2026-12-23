import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import { VariablePicker } from "./VariablePicker.js";

const field = "mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-accent";
export function ConnectorParams({
  command,
  variables,
  value,
  onChange,
}: {
  command: any;
  variables: any[];
  value: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
}) {
  const [advanced, setAdvanced] = useState(false);
  if (!command) return <p className="rounded-lg bg-stone/50 p-3 text-xs text-ink-muted">Select a Toolkit tool to load its parameters.</p>;
  const entries = Object.entries(command.params ?? {}) as Array<[string, any]>;
  if (!entries.length) return <p className="rounded-lg bg-stone/50 p-3 text-xs text-ink-muted">This tool takes no parameters.</p>;
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-ink-muted">Tool parameters</span>
        <button type="button" className="flex items-center gap-1 text-xs text-accent" onClick={() => setAdvanced((v) => !v)}>
          {advanced ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}JSON
        </button>
      </div>
      {advanced ? (
        <textarea
          className={`${field} min-h-40 font-mono text-xs`}
          defaultValue={JSON.stringify(value, null, 2)}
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
        entries.map(([key, spec]) => {
          const current = value?.[key];
          const listId = `connector-${command.name}-${key}`;
          return (
            <label className="block" key={key}>
              <span className="flex items-center justify-between">
                <span className="text-xs font-medium text-ink">
                  {key}
                  {spec.required && <span className="text-destructive"> *</span>}
                  <span className="ml-2 font-normal text-ink-muted">{spec.type}</span>
                </span>
                <VariablePicker variables={variables} onPick={(v: string) => onChange({ ...value, [key]: v })} />
              </span>
              {spec.options?.length ? (
                <>
                  <input
                    className={field}
                    list={listId}
                    value={String(current ?? "")}
                    onChange={(e) => onChange({ ...value, [key]: coerce(e.target.value, spec.type) })}
                    placeholder={`Select or map ${key}…`}
                  />
                  <datalist id={listId}>
                    {spec.options.map((option: string) => (
                      <option key={option} value={option} />
                    ))}
                  </datalist>
                </>
              ) : spec.type === "boolean" ? (
                <select
                  className={field}
                  value={current === undefined ? "" : String(current)}
                  onChange={(e) => onChange({ ...value, [key]: e.target.value === "" ? undefined : e.target.value === "true" })}
                >
                  <option value="">Not set</option>
                  <option value="true">true</option>
                  <option value="false">false</option>
                </select>
              ) : (
                <input
                  className={field}
                  type={spec.type === "number" ? "text" : spec.type === "date" ? "date" : "text"}
                  inputMode={spec.type === "number" ? "decimal" : undefined}
                  value={String(current ?? "")}
                  onChange={(e) => onChange({ ...value, [key]: coerce(e.target.value, spec.type) })}
                  placeholder={spec.type === "number" ? "25 or {{ $nodes.previous.output.limit }}" : `Value or {{ mapping }}`}
                />
              )}
              <span className="mt-1 block text-[11px] leading-4 text-ink-muted">{spec.description}</span>
            </label>
          );
        })
      )}
      <p className="text-[11px] leading-4 text-ink-muted">
        Start typing for suggestions. Use {"{{ $trigger… }}"} or {"{{ $nodes… }}"} for dynamic values.
      </p>
    </div>
  );
}
function coerce(value: string, type: string): unknown {
  if (type === "number" && value.trim() !== "" && !value.includes("{{") && Number.isFinite(Number(value))) return Number(value);
  return value;
}
