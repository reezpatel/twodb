import { ChevronDown, ChevronRight } from "lucide-react";
import * as React from "react";
import { Button } from "../ui/button/button";
import { Field } from "../ui/field/field";
import { Input } from "../ui/form/input";
import { JsonEditor } from "../ui/json/json-editor";
import { Select } from "../ui/select/select";
import { VariablePicker } from "./variable-picker";
import type { VariableOption } from "./workflow-types";

export interface ConnectorParamSpec {
  type?: string;
  required?: boolean;
  description?: string;
  options?: string[];
}

export interface ConnectorParamsFormProps {
  /** Param specs by name. `undefined` = no tool selected. */
  params: Record<string, ConnectorParamSpec> | undefined;
  commandName?: string;
  variables: VariableOption[];
  value: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
}

function coerce(value: string, type?: string): unknown {
  if (type === "number" && value.trim() !== "" && !value.includes("{{") && Number.isFinite(Number(value))) return Number(value);
  return value;
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg bg-stone p-3 text-xs text-ink-muted">{children}</p>;
}

/** Form generated from a connector tool's parameter schema, with variable mapping and a JSON fallback. */
function ConnectorParamsForm({ params, commandName, variables, value, onChange }: ConnectorParamsFormProps) {
  const [advanced, setAdvanced] = React.useState(false);
  if (!params) return <Note>Select a Toolkit tool to load its parameters.</Note>;
  const entries = Object.entries(params);
  if (!entries.length) return <Note>This tool takes no parameters.</Note>;
  return (
    <div data-slot="connector-params-form" className="grid gap-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-ink-muted">Tool parameters</span>
        <Button type="button" variant="ghost" size="sm" onClick={() => setAdvanced((v) => !v)}>
          {advanced ? <ChevronDown /> : <ChevronRight />} JSON
        </Button>
      </div>
      {advanced ? (
        <JsonEditor height="md" value={value} onChange={onChange} />
      ) : (
        entries.map(([key, spec]) => {
          const current = value?.[key];
          const listId = `connector-${commandName}-${key}`;
          return (
            <Field
              key={key}
              size="sm"
              htmlFor={listId}
              label={
                <>
                  {key}
                  {spec.required ? <span className="text-destructive"> *</span> : null}
                  <span className="ml-2 font-normal text-ink-muted">{spec.type}</span>
                </>
              }
              action={<VariablePicker variables={variables} onPick={(v) => onChange({ ...value, [key]: v })} />}
              hint={spec.description}
            >
              {spec.options?.length ? (
                <>
                  <Input
                    id={listId}
                    list={`${listId}-list`}
                    value={String(current ?? "")}
                    onChange={(e) => onChange({ ...value, [key]: coerce(e.target.value, spec.type) })}
                    placeholder={`Select or map ${key}…`}
                  />
                  <datalist id={`${listId}-list`}>
                    {spec.options.map((o) => (
                      <option key={o} value={o} />
                    ))}
                  </datalist>
                </>
              ) : spec.type === "boolean" ? (
                <Select
                  id={listId}
                  value={String(current ?? "")}
                  onChange={(e) => onChange({ ...value, [key]: e.target.value === "true" ? true : e.target.value === "false" ? false : e.target.value })}
                >
                  <option value="">—</option>
                  <option value="true">true</option>
                  <option value="false">false</option>
                </Select>
              ) : (
                <Input
                  id={listId}
                  type={spec.type === "date" ? "date" : "text"}
                  inputMode={spec.type === "number" ? "decimal" : undefined}
                  value={String(current ?? "")}
                  onChange={(e) => onChange({ ...value, [key]: coerce(e.target.value, spec.type) })}
                  placeholder={spec.type === "number" ? "25 or {{ $nodes.previous.output.limit }}" : "Value or {{ mapping }}"}
                />
              )}
            </Field>
          );
        })
      )}
      <p className="text-[11px] leading-4 text-ink-muted">
        Start typing for suggestions. Use {"{{ $trigger… }}"} or {"{{ $nodes… }}"} for dynamic values.
      </p>
    </div>
  );
}

export { ConnectorParamsForm };
