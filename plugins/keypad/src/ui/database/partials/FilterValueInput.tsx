import { Button, Input, PopoverMenu, Select } from "@twodb/blocks";
import type { Field, FilterCondition } from "../../../shared/model.js";
import { VALUELESS_OPERATORS } from "../../../shared/model.js";
import { OptionSelect } from "../fields/editors/OptionSelect.js";
import { PersonEditor } from "../fields/editors/PersonEditor.js";
import { RelationEditor } from "../fields/editors/RelationEditor.js";
import { CellDisplay } from "../fields/CellDisplay.js";

const RELATIVE = [
  ["today", "Today"],
  ["tomorrow", "Tomorrow"],
  ["yesterday", "Yesterday"],
  ["one_week_ago", "One week ago"],
  ["one_week_from_now", "One week from now"],
  ["one_month_ago", "One month ago"],
  ["one_month_from_now", "One month from now"],
];

/** Value editor for a filter condition, by field type. */
export function FilterValueInput({ field, cond, onChange }: { field: Field; cond: FilterCondition; onChange: (v: unknown) => void }) {
  if (VALUELESS_OPERATORS.has(cond.operator)) return null;
  const vt = field.type === "rollup" || field.type === "formula" ? field.valueType : null;
  const arrayValue = Array.isArray(cond.value) ? cond.value : cond.value ? [cond.value] : [];

  if (
    field.type === "select" ||
    field.type === "status" ||
    field.type === "multi_select" ||
    field.type === "person" ||
    field.type === "relation" ||
    field.type === "created_by"
  ) {
    const display = field.type === "created_by" ? { ...field, type: "person" as const } : field;
    return (
      <PopoverMenu
        trigger={
          <Button type="button" variant="outline" size="sm" width="full" align="start" className="overflow-hidden font-normal text-ink">
            {arrayValue.length ? (
              <CellDisplay field={display} value={field.type === "select" || field.type === "status" ? arrayValue[0] : arrayValue} />
            ) : (
              <span className="text-ink-muted">Select…</span>
            )}
          </Button>
        }
      >
        {field.type === "person" || field.type === "created_by" ? (
          <PersonEditor value={arrayValue} onChange={onChange} fieldId={field.id} />
        ) : field.type === "relation" ? (
          <RelationEditor field={field} value={arrayValue} onChange={onChange} />
        ) : (
          <OptionSelect field={field} value={arrayValue} onChange={onChange} multi />
        )}
      </PopoverMenu>
    );
  }
  if (field.type === "date" || field.type === "created_time" || field.type === "updated_time" || vt === "date") {
    const v = typeof cond.value === "string" ? cond.value : "";
    const relative = RELATIVE.some(([k]) => k === v);
    return (
      <div className="flex gap-1">
        <Select
          size="sm"
          value={relative ? v : "exact"}
          onChange={(e) => onChange(e.target.value === "exact" ? new Date().toISOString().slice(0, 10) : e.target.value)}
        >
          {RELATIVE.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
          <option value="exact">Exact date</option>
        </Select>
        {!relative ? <Input size="sm" type="date" value={v.slice(0, 10)} onChange={(e) => onChange(e.target.value)} /> : null}
      </div>
    );
  }
  if (field.type === "number" || vt === "number")
    return (
      <Input
        size="sm"
        inputMode="decimal"
        defaultValue={cond.value as number | undefined}
        onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
        placeholder="Value"
      />
    );
  return <Input size="sm" defaultValue={(cond.value as string) ?? ""} onChange={(e) => onChange(e.target.value)} placeholder="Value" />;
}
