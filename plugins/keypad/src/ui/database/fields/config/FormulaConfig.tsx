import { Button, Textarea } from "@twodb/blocks";
import { useState } from "react";
import type { Field, FieldConfig } from "../../../../shared/model.js";

const FUNCS =
  "if, empty, concat, join, length, lower, upper, trim, contains, replace, slice, format, toNumber, abs, round, ceil, floor, sqrt, pow, min, max, now, today, year, month, day, dateAdd, dateSubtract, dateBetween, formatDate";

export function FormulaConfig({ field, fields, onSave }: { field: Field; fields: Field[]; onSave: (config: FieldConfig) => void }) {
  const [expr, setExpr] = useState(field.config.formula?.expression ?? "");
  const dirty = expr !== (field.config.formula?.expression ?? "");
  const insert = (s: string) => setExpr((e) => (e ? `${e} ${s}` : s));
  return (
    <div className="space-y-2 px-2 py-2">
      <Textarea
        value={expr}
        onChange={(e) => setExpr(e.target.value)}
        rows={3}
        spellCheck={false}
        font="mono"
        height="auto"
        placeholder='prop("Price") * prop("Qty")'
      />
      {field.error && !dirty ? <p className="text-[12px] text-destructive">{field.error}</p> : null}
      <div className="flex flex-wrap gap-1">
        {fields
          .filter((f) => f.id !== field.id)
          .map((f) => (
            <Button key={f.id} type="button" variant="soft" size="xs" onClick={() => insert(`prop("${f.name}")`)}>
              {f.name}
            </Button>
          ))}
      </div>
      <p className="text-[11px] leading-snug text-ink-muted">Functions: {FUNCS}. Operators: + - * / % ^ == != &gt; &lt; and or not.</p>
      <Button type="button" size="sm" width="full" disabled={!dirty} onClick={() => onSave({ ...field.config, formula: { expression: expr } })}>
        Save formula
      </Button>
    </div>
  );
}
