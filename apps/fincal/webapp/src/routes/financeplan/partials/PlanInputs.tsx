import { Input } from "@twodb/blocks";
import { PLAN_FIELDS, type NumericKey } from "../useFinancePlanPage";
import { Field, Section } from "../../../components/Ui";

export function PlanInputs({ form, setField }: { form: Record<string, string>; setField: (k: NumericKey, v: string) => void }) {
  return (
    <Section title="Assumptions">
      <div className="grid gap-3 sm:grid-cols-2">
        {PLAN_FIELDS.map((f) => (
          <Field key={f.key} label={f.label + (f.suffix ? ` (${f.suffix})` : "")} hint={f.hint}>
            <Input type="number" min={0} step={f.step ?? 1} value={form[f.key] ?? ""} onChange={(e) => setField(f.key, e.target.value)} />
          </Field>
        ))}
      </div>
    </Section>
  );
}
