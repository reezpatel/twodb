import { CHART_COLORS } from "../../lib/meta";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Printer, RotateCcw } from "lucide-react";
import { Button, FincalLoading, FincalPageBody, FincalPageHeader, SectionCard } from "@twodb/blocks";
import { pct, todayIso } from "../../lib/format";
import { useSpace } from "../../lib/space";
import { useFinancePlanPage } from "./useFinancePlanPage";
import { ExpenseEditor } from "./partials/ExpenseEditor";
import { PlanChart } from "./partials/PlanChart";
import { PlanInputs } from "./partials/PlanInputs";
import { PlanSheet } from "./partials/PlanSheet";
import { PlanStats } from "./partials/PlanStats";
import { SavingSchedule } from "./partials/SavingSchedule";
import { PlanPrint } from "./print/PlanPrint";
import "./print/print.css";

export function FinancePlanPage() {
  const { currency, spaceName } = useSpace();
  const p = useFinancePlanPage();
  // The print document is mounted only while printing, into <body> (outside the app root) so the print CSS can hide everything else.
  const [printing, setPrinting] = useState(false);
  const [printHost, setPrintHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!printing) return;
    const el = document.createElement("div");
    el.id = "fp-print-host";
    document.body.appendChild(el);
    setPrintHost(el);
    const done = () => {
      setPrinting(false);
      setPrintHost(null);
      el.remove();
      window.removeEventListener("afterprint", done);
    };
    window.addEventListener("afterprint", done);
    // Safety net: if afterprint never fires (some embedded webviews), stop after a while.
    const t = setTimeout(done, 60_000);
    return () => {
      clearTimeout(t);
      window.removeEventListener("afterprint", done);
    };
  }, [printing]);
  // Open the dialog once the document has actually rendered (next frame, so layout is complete).
  useEffect(() => {
    if (printing && printHost) requestAnimationFrame(() => requestAnimationFrame(() => window.print()));
  }, [printing, !!printHost]);
  if (p.loading) return <FincalLoading />;
  const r = p.result?.valid ? p.result : null;
  const retirementIn = Number(p.form.retirementAge) - Number(p.form.currentAge);

  return (
    <FincalPageBody width="wide">
      <FincalPageHeader
        title="Finance planning"
        subtitle="How much to save every month from today so your corpus funds retirement and leaves behind what you want."
        actions={
          <>
            {p.dirty ? (
              <Button variant="ghost" size="sm" onClick={p.reset}>
                <RotateCcw />
                Reset
              </Button>
            ) : null}
            <Button variant="ghost" size="sm" onClick={() => setPrinting(true)} disabled={!r || !p.input} title="Open the print dialog — choose “Save as PDF”">
              <Printer />
              Print
            </Button>
            <Button size="sm" onClick={() => p.save.mutate()} disabled={!p.dirty || !r || p.save.isPending}>
              Save plan
            </Button>
          </>
        }
      />
      {printing && printHost && r && p.input ? createPortal(<PlanPrint r={r} input={p.input} spaceName={spaceName} date={todayIso()} />, printHost) : null}

      {r ? (
        <div className="mb-6">
          <PlanStats r={r} inflation={Number(p.form.inflation)} />
        </div>
      ) : (
        <div className="mb-6">
          <SectionCard>
            <p className={`text-sm ${p.incomplete ? "text-ink-muted" : "text-destructive"}`}>
              {p.incomplete ? "Fill in every field to see the plan." : p.result && !p.result.valid ? p.result.error : "Enter valid numbers to see the plan."}
            </p>
          </SectionCard>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-5">
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-2">
          <PlanInputs form={p.form} setField={p.setField} />
          <ExpenseEditor items={p.expenses} actions={{ add: p.addExpense, remove: p.removeExpense, update: p.updateExpense }} retirementIn={retirementIn} />
        </div>
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-3">
          {r ? (
            <>
              <PlanChart r={r} />
              <SectionCard title="Where the retirement corpus goes">
                <div className="flex flex-col gap-3 text-sm">
                  <Row label="Funds your spending" value={r.corpusForSpending} pctOf={r.corpusAtRetirement} color={CHART_COLORS.primary} />
                  <Row label="Left as legacy" value={r.corpusForLegacy} pctOf={r.corpusAtRetirement} color={CHART_COLORS.positive} />
                </div>
                <p className="mt-3 text-xs text-ink-muted">
                  Of the corpus at retirement, {pct((r.corpusForLegacy / r.corpusAtRetirement) * 100, 0)} is needed just to leave behind. Current savings
                  already cover {pct((Number(p.form.currentSavings) / r.corpusAtRetirement) * 100, 0)} of it.
                </p>
              </SectionCard>
            </>
          ) : null}
        </div>
      </div>
      {r ? (
        <div className="mt-4 grid gap-4 lg:grid-cols-5">
          <div className="min-w-0 lg:col-span-2">
            <SavingSchedule r={r} stepRate={Number(p.form.stepRate)} stepYears={Number(p.form.stepYears)} />
          </div>
          <div className="min-w-0 lg:col-span-3">
            <PlanSheet r={r} currency={currency} />
          </div>
        </div>
      ) : null}
    </FincalPageBody>
  );
}

function Row({ label, value, pctOf, color }: { label: string; value: number; pctOf: number; color: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="flex items-center gap-2">
        <span className="size-2.5 rounded-full" style={{ background: color }} />
        {label}
      </span>
      <span className="tabular-nums">{pct(pctOf > 0 ? (value / pctOf) * 100 : 0, 0)}</span>
    </div>
  );
}
