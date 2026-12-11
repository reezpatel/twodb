import { CHART_COLORS } from "../../lib/meta";
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  Button,
  ColorDot,
  EmptyState,
  FincalLoading,
  FincalPageBody,
  FincalPageHeader,
  Input,
  MeterBar,
  MonthNav,
  SectionCard,
  Select,
  StatCard,
} from "@twodb/blocks";
import { useSpace } from "../../lib/space";
import { useApiMutation, useBudgets, useCategories } from "../../lib/queries";
import { del, put } from "../../lib/api";
import { addMonths, monthLong, pct, thisMonth } from "../../lib/format";

export function BudgetsPage() {
  const { spaceId, money } = useSpace();
  const [month, setMonth] = useState(thisMonth());
  const { data, isLoading } = useBudgets(spaceId, month);
  const { data: cats = [] } = useCategories(spaceId);
  const [catId, setCatId] = useState("");
  const [amount, setAmount] = useState("");
  const [edit, setEdit] = useState<{ id: string; categoryId: string; value: string } | null>(null);
  const setBudget = useApiMutation(
    (v: { categoryId: string; amount: number }) => put("/budgets", { spaceId, ...v }),
    () => {
      setCatId("");
      setAmount("");
      setEdit(null);
    },
  );
  const remove = useApiMutation((id: string) => del(`/budgets/${id}`));
  if (isLoading || !data) return <FincalLoading />;
  const available = cats.filter((c) => c.kind === "expense" && !data.items.some((i) => i.categoryId === c.id));
  const t = data.totals;

  return (
    <FincalPageBody>
      <FincalPageHeader
        title="Budgets"
        subtitle={`Monthly category budgets · ${monthLong(month)}`}
        actions={
          <MonthNav
            label={monthLong(month)}
            onPrev={() => setMonth(addMonths(month, -1))}
            onToday={() => setMonth(thisMonth())}
            onNext={() => setMonth(addMonths(month, 1))}
          />
        }
      />
      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <StatCard label="Budgeted" value={money(t.budget)} />
        <StatCard label="Spent (budgeted)" value={money(t.spent)} sub={t.budget > 0 ? `${pct((t.spent / t.budget) * 100, 0)} of budget` : undefined} />
        <StatCard label={t.remaining >= 0 ? "Remaining" : "Over budget"} value={money(Math.abs(t.remaining))} tone={t.remaining >= 0 ? "good" : "bad"} />
      </div>

      <SectionCard title="Category budgets" spaced>
        {!data.items.length ? (
          <EmptyState title="No budgets set" description="Pick a category and a monthly amount below." />
        ) : (
          <ul className="divide-y divide-outline">
            {data.items.map((b) => (
              <li key={b.id} className="py-3">
                <div className="flex items-center gap-3 text-sm">
                  <ColorDot color={b.color} />
                  <span className="flex-1 font-medium">{b.categoryName}</span>
                  {edit?.id === b.id ? (
                    <form
                      className="flex gap-1"
                      onSubmit={(e) => {
                        e.preventDefault();
                        setBudget.mutate({ categoryId: b.categoryId, amount: Number(edit.value) });
                      }}
                    >
                      <Input
                        autoFocus
                        className="h-8 w-28"
                        type="number"
                        min="0"
                        value={edit.value}
                        onChange={(e) => setEdit({ ...edit, value: e.target.value })}
                      />
                      <Button size="sm" type="submit">
                        Save
                      </Button>
                    </form>
                  ) : (
                    <Button
                      variant="subtle"
                      size="xs"
                      className="tabular-nums hover:underline"
                      onClick={() => setEdit({ id: b.id, categoryId: b.categoryId, value: String(b.amount) })}
                    >
                      {money(b.spent)} <span className="text-ink-muted">/ {money(b.amount)}</span>
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" aria-label="Remove budget" onClick={() => remove.mutate(b.id)}>
                    <Trash2 />
                  </Button>
                </div>
                <MeterBar offset="md" pct={b.pct} over={b.pct > 100} color={b.pct > 80 ? CHART_COLORS.warning : b.color} />
                <div className={`mt-1 text-xs ${b.remaining < 0 ? "text-destructive" : "text-ink-muted"}`}>
                  {b.remaining >= 0 ? `${money(b.remaining)} left` : `${money(-b.remaining)} over`} · {pct(b.pct, 0)}
                </div>
              </li>
            ))}
          </ul>
        )}
        {available.length ? (
          <form
            className="mt-4 flex flex-wrap gap-2 border-t border-outline pt-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (catId && Number(amount) >= 0) setBudget.mutate({ categoryId: catId, amount: Number(amount) });
            }}
          >
            <Select span="lg" value={catId} onChange={(e) => setCatId(e.target.value)}>
              <option value="">Add category…</option>
              {available.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Input className="w-36" type="number" min="0" placeholder="Monthly amount" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <Button type="submit" disabled={!catId || !amount}>
              <Plus />
              Add
            </Button>
          </form>
        ) : null}
      </SectionCard>

      {data.unbudgeted.length ? (
        <SectionCard title={`Unbudgeted spending · ${money(t.unbudgetedSpent)}`}>
          <ul className="space-y-1.5 text-sm">
            {data.unbudgeted.map((u) => (
              <li key={u.categoryName} className="flex items-center gap-2">
                <ColorDot color={u.color} />
                <span className="flex-1">{u.categoryName}</span>
                <span className="tabular-nums">{money(u.spent)}</span>
                {u.categoryId ? (
                  <Button variant="ghost" size="sm" onClick={() => setBudget.mutate({ categoryId: u.categoryId!, amount: Math.ceil(u.spent / 100) * 100 })}>
                    Budget this
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </SectionCard>
      ) : null}
    </FincalPageBody>
  );
}
