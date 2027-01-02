import { Badge, Button, Card, CardContent, Field, Figure, Figures, Grid, Input, ItemCard, ItemCardAction, Select, Stack, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Text, IconButton, useLargeViewport } from "@twodb/blocks";
import { Calculator, Plus, Printer, Save } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { newId } from "@twodb/app-kit/lib";
import { useNavigate, useParams } from "react-router";
import { List, Row } from "../parts/List.tsx";
import { useFincal } from "../context.tsx";
import { useHost, useQuickAction, useRead } from "../parts/data.ts";
import { Money, Nothing, Problem, SectionTitle } from "../parts/show.tsx";
import { kindName, parseMoney } from "../lib/format.ts";
import type { BigExpense, CalculatorInput, PlanInput } from "../api/fincal.ts";
import { Header } from "../parts/Header.tsx";

const calculators = ["emi", "sip", "single", "fd", "rd", "goal", "withdrawal", "fire", "cagr", "inflation", "card_debt", "ppf"];
const defaultInput: CalculatorInput = { principal: 100000000, monthly: 1000000, rate: 1000, inflation: 600, months: 240, years: 20, target: 500000000, current: 5000000, annual: 12000000, step_up: 500, age: 35, retire_at: 55, live_until: 90, times: 4, extra: 0 };

export function PlansPage({ calculators: showCalculators = false }: { calculators?: boolean }) {
  const large = useLargeViewport();
  const { base, person, nameOf } = useFincal();
  const { me } = useFincal();
  const host = useHost();
  const navigate = useNavigate();
  const { id, name } = useParams();
  const plans = useRead("plans", "fincal.plan.list", {});
  const saved = id ? plans.data?.find((p) => p.id === id) : undefined;
  const [mode, setMode] = useState<"Retirement" | "Finance">("Retirement");
  const [planName, setPlanName] = useState("My financial plan");
  const [owner, setOwner] = useState<string | null>(person);
  const [stepYears, setStepYears] = useState(10), [legacy, setLegacy] = useState("0"), [bigExpenses, setBigExpenses] = useState<BigExpense[]>([]);
  const [age, setAge] = useState(35), [retireAt, setRetireAt] = useState(55), [liveUntil, setLiveUntil] = useState(90);
  const [spending, setSpending] = useState("90000"), [saving, setSaving] = useState("100000"), [savings, setSavings] = useState("1000000");
  const [inflation, setInflation] = useState(6), [before, setBefore] = useState(10), [after, setAfter] = useState(7), [stepUp, setStepUp] = useState(5);
  useEffect(() => {
    if (!saved?.input) return;
    const retirement = "Retirement" in saved.input ? saved.input.Retirement.input : null;
    const finance = "Finance" in saved.input ? saved.input.Finance.input : null;
    const input = retirement ?? finance;
    if (!input) return;
    setMode(retirement ? "Retirement" : "Finance");
    setPlanName(saved.name); setOwner(saved.owner_id);
    setAge(input.age); setRetireAt(input.retire_at); setLiveUntil(input.live_until);
    setSpending(String(input.monthly_spending / 100)); setSavings(String((input.savings ?? 0) / 100));
    setInflation(input.inflation / 100); setBefore(input.return_before / 100); setAfter(input.return_after / 100); setStepUp(input.step_up / 100);
    if (retirement) setSaving(String(retirement.monthly_saving / 100));
    if (finance) { setStepYears(finance.step_years); setLegacy(String(finance.legacy / 100)); setBigExpenses(finance.big_expenses); }
  }, [saved]);
  const [result, setResult] = useState<import("../api/fincal.ts").PlanResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const input: PlanInput = useMemo(() => {
    const common = { age, retire_at: retireAt, live_until: liveUntil, monthly_spending: parseMoney(spending) ?? 0, savings: parseMoney(savings) ?? 0, step_up: Math.round(stepUp * 100), inflation: Math.round(inflation * 100), return_before: Math.round(before * 100), return_after: Math.round(after * 100) };
    return mode === "Retirement" ? { Retirement: { input: { ...common, monthly_saving: parseMoney(saving) ?? 0 } } } : { Finance: { input: { ...common, step_years: stepYears, legacy: parseMoney(legacy) ?? 0, big_expenses: bigExpenses } } };
  }, [mode, age, retireAt, liveUntil, spending, saving, savings, stepUp, inflation, before, after, stepYears, legacy, bigExpenses]);
  const calculate = async () => { setBusy(true); setError(undefined); try { setResult(await host.call("fincal.plan.calculate", { input })); } catch (e) { setError(e); } finally { setBusy(false); } };
  const save = useQuickAction((planName: string) => host.call("fincal.plan.save", { plan: { id: saved?.id ?? newId<"PlanRow">(), owner_id: saved?.owner_id ?? owner, name: planName, input, place: Date.now().toString(36), edited_at: Date.now() } }), ["plans"], "Plan saved.");
  if (showCalculators) return <Calculators selected={name ?? "emi"} />;
  return <>
    <Header title={saved?.name ?? "Financial plans"} action={{ label: saved ? "Save changes" : "Save current scenario", icon: <Save />, disabled: !planName.trim() || save.busy, onSelect: () => void save.start(planName) }} />
    <Grid columns="main-side" gap="lg" align="start">
      <Card><CardContent><Stack gap="lg"><SectionTitle title="Try a different future" /><Grid columns="up-to-2" gap="md"><Field label="Plan name"><Input value={planName} onChange={(e) => setPlanName(e.target.value)} maxLength={200} /></Field><Field label="Owned by"><Select value={owner ?? "all"} onValueChange={(v) => setOwner(v === "all" ? null : v)} options={[{ value: "all", label: "Household" }, { value: me.user as string, label: "Mine" }]} /></Field><Field label="Plan type"><Select value={mode} onValueChange={(v) => setMode(v as typeof mode)} options={[{ value: "Retirement", label: "Will my retirement money last?" }, { value: "Finance", label: "How much must I save?" }]} /></Field><Field label="Current age"><Input type="number" value={age} onChange={(e) => setAge(Number(e.target.value))} /></Field><Field label="Retirement age"><Input type="number" value={retireAt} onChange={(e) => setRetireAt(Number(e.target.value))} /></Field><Field label="Plan until age"><Input type="number" value={liveUntil} onChange={(e) => setLiveUntil(Number(e.target.value))} /></Field><Field label="Monthly spending (₹)"><Input inputMode="decimal" value={spending} onChange={(e) => setSpending(e.target.value)} /></Field>{mode === "Retirement" ? <Field label="Monthly saving (₹)"><Input inputMode="decimal" value={saving} onChange={(e) => setSaving(e.target.value)} /></Field> : null}<Field label="Current savings (₹)"><Input inputMode="decimal" value={savings} onChange={(e) => setSavings(e.target.value)} /></Field><Field label="Inflation (% yearly)"><Input type="number" value={inflation} onChange={(e) => setInflation(Number(e.target.value))} /></Field><Field label="Return before retirement (%)"><Input type="number" value={before} onChange={(e) => setBefore(Number(e.target.value))} /></Field><Field label="Return after retirement (%)"><Input type="number" value={after} onChange={(e) => setAfter(Number(e.target.value))} /></Field><Field label="Saving step-up (% yearly)"><Input type="number" value={stepUp} onChange={(e) => setStepUp(Number(e.target.value))} /></Field>{mode === "Finance" ? <><Field label="Step-up lasts (years)"><Input type="number" min={1} value={stepYears} onChange={(e) => setStepYears(Number(e.target.value))} /></Field><Field label="Leave behind (₹)"><Input inputMode="decimal" value={legacy} onChange={(e) => setLegacy(e.target.value)} /></Field></> : null}</Grid>{mode === "Finance" ? <Stack gap="md"><SectionTitle title="Big expenses on the way" action={<IconButton label="Add expense" variant="outline" size="sm" onClick={() => setBigExpenses((all) => [...all, { name: "", amount: 0, in_years: 1 }])}><Plus /></IconButton>} />{bigExpenses.map((expense, index) => <Grid key={index} columns="up-to-3" gap="sm"><Field label="Expense"><Input value={expense.name} onChange={(e) => setBigExpenses((all) => all.map((x, i) => i === index ? { ...x, name: e.target.value } : x))} /></Field><Field label="Amount (₹)"><Input inputMode="decimal" value={String(expense.amount / 100)} onChange={(e) => setBigExpenses((all) => all.map((x, i) => i === index ? { ...x, amount: parseMoney(e.target.value) ?? 0 } : x))} /></Field><Field label="In years"><Input type="number" min={0} value={expense.in_years} onChange={(e) => setBigExpenses((all) => all.map((x, i) => i === index ? { ...x, in_years: Number(e.target.value) } : x))} /></Field></Grid>)}</Stack> : null}<Button disabled={busy} onClick={() => void calculate()}><Calculator /> Calculate</Button>{error ? <Problem error={error} /> : null}</Stack></CardContent></Card>
      <Stack gap="lg">{result ? <><Figures><Figure label="Monthly saving needed" value={<Money value={result.monthly_saving} />} hint="To meet the assumptions" /><Figure label="Expected saving" value={<Money value={result.expected} />} hint="At the entered pace" /><Figure label="Money lasts until" value={result.gone_at ? `about age ${result.gone_at}` : `about age ${liveUntil}`} hint="Estimated, not guaranteed" /><Figure label="Final real balance" value={<Money value={result.years.at(-1)?.real_balance ?? 0} signed />} hint="In today’s money" /></Figures><Button variant="outline" onClick={() => window.print()}><Printer /> Print plan</Button></> : <Card><CardContent><Text type="body-muted">Enter your assumptions and calculate to see a year-by-year projection.</Text></CardContent></Card>}</Stack>
    </Grid>
    {result ? <Card className="mt-6"><CardContent className="p-0"><Table><TableHeader><TableRow><TableHead>Age</TableHead><TableHead>Year</TableHead><TableHead align="end">Saved</TableHead><TableHead align="end">Spent</TableHead><TableHead align="end">Balance</TableHead><TableHead align="end">Today’s money</TableHead></TableRow></TableHeader><TableBody>{result.years.map((year) => <TableRow key={year.year}><TableCell>{year.age}</TableCell><TableCell>{year.year}</TableCell><TableCell align="end"><Money value={year.saved} /></TableCell><TableCell align="end"><Money value={year.spent} /></TableCell><TableCell align="end"><Money value={year.balance} /></TableCell><TableCell align="end"><Money value={year.real_balance} /></TableCell></TableRow>)}</TableBody></Table></CardContent></Card> : null}
    <Stack gap="md" className="mt-6"><SectionTitle title="Saved plans" />{plans.data?.length ? large ? <Grid columns="cards" gap="lg">{plans.data.map((plan) => <ItemCard key={plan.id} hatched title={plan.name} description={`${nameOf(plan.owner_id)} · updated ${new Date(plan.edited_at).toLocaleDateString("en-IN")}`} href={`${base}/plans/${plan.id}${location.search}`} badge={<Badge>{plan.input ? "Retirement" in plan.input ? "Retirement" : "Finance" : "Empty"}</Badge>}><ItemCardAction><Button size="sm" variant="outline" onClick={() => { if (plan.input) void navigate(`${base}/plans/${plan.id}${location.search}`); }}>Open plan</Button></ItemCardAction></ItemCard>)}</Grid> : <List label="Saved plans">{plans.data.map((plan) => <Row key={plan.id} title={plan.name} sub={`${nameOf(plan.owner_id)} · updated ${new Date(plan.edited_at).toLocaleDateString("en-IN")}`} onOpen={() => { if (plan.input) void navigate(`${base}/plans/${plan.id}${location.search}`); }} />)}</List> : <Nothing title="No saved scenarios" description="Calculate a future, then save it to compare later." />}</Stack>
  </>;
}
function Calculators({ selected }: { selected: string }) {
  const host = useHost();
  const [name, setName] = useState(calculators.includes(selected) ? selected : "emi");
  const [input, setInput] = useState<CalculatorInput>(defaultInput);
  const [result, setResult] = useState<import("../api/fincal.ts").CalculatorResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const set = (key: keyof CalculatorInput, value: number) => setInput((all) => ({ ...all, [key]: value }));
  const calculate = async () => { setBusy(true); try { setResult(await host.call("fincal.calculator.calculate", { name, input })); setError(undefined); } catch (e) { setError(e); } finally { setBusy(false); } };
  const amountField = (label: string, key: "principal" | "monthly" | "target" | "current" | "annual" | "extra") => <Field label={label}><Input inputMode="decimal" value={String(input[key] / 100)} onChange={(e) => set(key, parseMoney(e.target.value) ?? 0)} /></Field>;
  return <><Header title="Calculators" />
    <Grid columns="main-side" gap="lg" align="start"><Card><CardContent><Stack gap="md"><Field label="Calculator"><Select value={name} onValueChange={(v) => { setName(v); setResult(null); }} options={calculators.map((v) => ({ value: v, label: kindName(v) }))} /></Field><Grid columns="up-to-2" gap="md">{amountField("Principal or starting amount (₹)", "principal")}{amountField("Monthly amount (₹)", "monthly")}{amountField("Target amount (₹)", "target")}{amountField("Current value (₹)", "current")}<Field label="Yearly rate (%)"><Input type="number" value={input.rate / 100} onChange={(e) => set("rate", Math.round(Number(e.target.value) * 100))} /></Field><Field label="Inflation (% yearly)"><Input type="number" value={input.inflation / 100} onChange={(e) => set("inflation", Math.round(Number(e.target.value) * 100))} /></Field><Field label="Months"><Input type="number" value={input.months} onChange={(e) => set("months", Number(e.target.value))} /></Field><Field label="Years"><Input type="number" value={input.years} onChange={(e) => set("years", Number(e.target.value))} /></Field><Field label="Compounding times a year"><Select value={String(input.times)} onValueChange={(v) => set("times", Number(v))} options={[0, 1, 2, 4, 12].map((v) => ({ value: String(v), label: v ? String(v) : "Interest paid out" }))} /></Field></Grid><Button disabled={busy} onClick={() => void calculate()}><Calculator /> Calculate</Button>{error ? <Problem error={error} /> : null}</Stack></CardContent></Card><Stack>{result ? <Figures><Figure label="Estimated answer" value={<Money value={result.amount} />} hint={kindName(name)} /><Figure label="Total" value={<Money value={result.total} />} hint="Contributions or final value, by calculator" /><Figure label="Interest" value={<Money value={result.interest} />} hint="Estimated" /><Figure label="Duration" value={result.months ? `${result.months} months` : `${input.years} years`} hint="Planning assumption" /></Figures> : <Card><CardContent><Text type="body-muted">Choose a calculator and enter your assumptions.</Text></CardContent></Card>}</Stack></Grid>
  </>;
}
