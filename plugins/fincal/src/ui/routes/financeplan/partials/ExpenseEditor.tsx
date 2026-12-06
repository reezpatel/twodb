import { Plus, Trash2 } from "lucide-react";
import { Button, Input } from "@twodb/blocks";
import { useSpace } from "../../../lib/space";
import type { ExpenseDraft } from "../useFinancePlanPage";
import { Section } from "../../../components/Ui";

type Actions = { add: () => void; remove: (id: string) => void; update: (id: string, patch: Partial<ExpenseDraft>) => void };

/** Planned big expenses, paid from the plan's savings (today's money + years from now). */
export function ExpenseEditor({ items, actions, retirementIn }: { items: ExpenseDraft[]; actions: Actions; retirementIn: number }) {
  const { money } = useSpace();
  return (
    <Section
      title="Planned big expenses"
      actions={
        <Button size="sm" variant="ghost" onClick={actions.add}>
          <Plus />
          Add
        </Button>
      }
    >
      <p className="mb-3 text-xs text-ink-muted">
        House, education, wedding, car… paid from this plan, before or after retirement. Amount is in today's money.
      </p>
      {items.length ? (
        <div className="flex flex-col gap-2">
          {items.map((e) => {
            const years = Number(e.yearsFromNow);
            const when = !Number.isFinite(years) || e.yearsFromNow === "" ? "" : years < retirementIn ? "before retirement" : "in retirement";
            return (
              <div key={e.id} className="grid grid-cols-[1fr_auto] items-center gap-2 sm:grid-cols-[1fr_10rem_6rem_auto]">
                <Input
                  placeholder="Name"
                  value={e.name}
                  onChange={(ev) => actions.update(e.id, { name: ev.target.value })}
                  aria-label="Expense name"
                  className="col-span-1"
                />
                <Button size="sm" variant="ghost" onClick={() => actions.remove(e.id)} aria-label="Remove" className="justify-self-end sm:order-last">
                  <Trash2 />
                </Button>
                <div className="col-span-2 flex gap-2 sm:col-span-1 sm:contents">
                  <Input
                    type="number"
                    min={0}
                    step={1000}
                    placeholder="Amount"
                    value={e.amount}
                    onChange={(ev) => actions.update(e.id, { amount: ev.target.value })}
                    aria-label="Amount in today's money"
                    className="flex-1 sm:flex-none"
                  />
                  <Input
                    type="number"
                    min={0}
                    step={1}
                    placeholder="In yrs"
                    value={e.yearsFromNow}
                    onChange={(ev) => actions.update(e.id, { yearsFromNow: ev.target.value })}
                    aria-label="Years from now"
                    className="w-24 sm:w-auto"
                  />
                </div>
                <p className="col-span-full text-xs text-ink-muted">
                  {when}
                  {e.amount && Number.isFinite(years) ? ` · about ${money(Number(e.amount) * Math.pow(1.06, years))} at that time` : ""}
                </p>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-sm text-ink-muted">None yet.</p>
      )}
    </Section>
  );
}
