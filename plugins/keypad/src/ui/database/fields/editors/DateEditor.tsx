import { Button, Input } from "@twodb/blocks";
import type { Field } from "../../../../shared/model.js";
import { dayKey } from "../../../lib/format.js";

/** Native date(/time) input + quick picks. Values are ISO strings. */
export function DateEditor({ field, value, onChange }: { field: Field; value: unknown; onChange: (v: unknown) => void }) {
  const withTime = !!field.config.date?.includeTime;
  const d = typeof value === "string" && value ? new Date(value) : null;
  const local = d ? (withTime ? `${dayKey(d)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : dayKey(d)) : "";
  const set = (s: string) => {
    if (!s) return onChange(null);
    const parsed = withTime ? new Date(s) : new Date(`${s}T12:00:00`);
    if (!Number.isNaN(parsed.getTime())) onChange(parsed.toISOString());
  };
  const quick = (offset: number) => {
    const t = new Date();
    t.setDate(t.getDate() + offset);
    t.setHours(12, 0, 0, 0);
    onChange(t.toISOString());
  };
  return (
    <div className="w-[250px] p-2">
      <Input size="sm" autoFocus type={withTime ? "datetime-local" : "date"} value={local} onChange={(e) => set(e.target.value)} />
      <div className="mt-2 flex flex-wrap gap-1">
        {[
          ["Today", 0],
          ["Tomorrow", 1],
          ["Next week", 7],
        ].map(([l, o]) => (
          <Button key={l} type="button" variant="soft" size="xs" onClick={() => quick(o as number)}>
            {l}
          </Button>
        ))}
        {d ? (
          <Button type="button" variant="quiet" size="xs" className="ml-auto" onClick={() => onChange(null)}>
            Clear
          </Button>
        ) : null}
      </div>
    </div>
  );
}
