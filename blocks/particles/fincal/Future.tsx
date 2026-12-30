import { ArrowLeft, ArrowRight, Calculator, CircleHelp, IndianRupee, Printer, Plus, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Alert, Badge, Button, Card, CardContent, Field, Figure, Figures, Grid, Input, ItemCard, ItemCardAction, PageHeader, Slider, Stack, Text } from "../../src";
import { money, PageState } from "./show";
import type { ScreenProps } from "./types";

export function PlansPage({ state, go, openDialog }: ScreenProps) {
  const add = <Button onClick={() => openDialog("plan")}><Plus /> New plan</Button>;
  return <>
    <PageHeader title="Financial plans" description="Put retirement, future expenses and what you want to leave behind in one place. Compare possibilities without touching your accounts." actions={add} />
    <PageState state={state} emptyTitle="Make your first plan" emptyText="Start with today’s income and spending, then add the future you want to test." action={add}>
      <Grid columns="cards" gap="lg"><ItemCard hatched title="A comfortable retirement" description="Household · updated 12 Dec 2026" href="#/fincal/plans/retirement" badge={<Badge tone="success">On track</Badge>} footer={<><span>Retire at 55</span><span>Money lasts to age 92</span></>}>
        <Stack gap="sm"><Text type="label">Monthly saving needed</Text><Text as="p" type="heading-3" className="tabular-nums">{money(125000)}</Text><Text type="body-muted">You currently put away {money(140000)} a month, leaving a small cushion.</Text></Stack><ItemCardAction><Button size="sm" variant="outline" onClick={() => go("/fincal/plans/retirement")}>Open plan <ArrowRight /></Button></ItemCardAction>
      </ItemCard><ItemCard title="Early retirement at 50" description="Household · scenario" href="#/fincal/plans/early" badge={<Badge tone="warning">Needs adjustment</Badge>} footer={<><span>Retire at 50</span><span>Money lasts to age 81</span></>}>
        <Stack gap="sm"><Text type="label">Monthly saving needed</Text><Text as="p" type="heading-3" className="tabular-nums">{money(198000)}</Text><Text type="body-muted">₹58,000 above your current pace. Try a later retirement or lower spending.</Text></Stack><ItemCardAction><Button size="sm" variant="outline" onClick={() => go("/fincal/plans/retirement")}>Compare scenario</Button></ItemCardAction>
      </ItemCard></Grid>
      <Alert tone="info" title="Estimates, not promises" className="mt-6">Plans use assumptions about inflation, returns and life expectancy. Every calculated result is marked “about”, and no money moves automatically.</Alert>
    </PageState>
  </>;
}

export function PlanPage({ state, go, toast }: ScreenProps) {
  const [retire, setRetire] = useState(55);
  const [spending, setSpending] = useState(90000);
  const [returns, setReturns] = useState(9);
  return <>
    <Button variant="ghost" size="sm" className="mb-3" onClick={() => go("/fincal/plans")}><ArrowLeft /> All plans</Button>
    <PageHeader title="A comfortable retirement" description="Household plan · compare the inputs, then print an A4 copy when it feels right." badges={<Badge tone="success">On track</Badge>} actions={<><Button variant="outline" onClick={() => toast("Print dialog opened in this preview.")}><Printer /> Print</Button><Button onClick={() => toast("Plan saved in this preview.", "success")}>Save plan</Button></>} />
    <PageState state={state}>
      <Figures><Figure label="At retirement" value={`about ${money(68400000)}`} hint={`When you turn ${retire} · today’s money`} /><Figure label="Monthly saving needed" value={money(125000)} hint={`Currently ${money(140000)} / month`} /><Figure label="Money lasts until" value="about age 92" hint="Life expectancy set to 90" /><Figure label="Legacy remaining" value={`about ${money(4200000)}`} hint="At age 90 · today’s money" /></Figures>
      <Grid columns="main-side" gap="lg" align="start" className="mt-6"><Card><CardContent><Stack gap="xl"><div><Text as="h3" type="heading-5">Try a different future</Text><Text type="caption">Changes here update this preview only until you save.</Text></div><Slider label="Retirement age" value={[retire]} onValueChange={([next = 0]) => setRetire(next)} min={40} max={70} step={1} /><Stack direction="row" justify="between"><Text type="caption">Retire at {retire}</Text><Text type="caption">20 years from now</Text></Stack><Field label="Monthly spending in retirement" hint="In today’s money, before inflation"><Input type="number" value={spending} onChange={(event) => setSpending(Number(event.target.value))} startIcon={<IndianRupee />} /></Field><Slider label="Expected yearly investment return" value={[returns]} onValueChange={([next = 0]) => setReturns(next)} min={4} max={14} step={.25} /><Text type="caption">About {returns}% a year · inflation assumed at 6%</Text><div className="grid grid-cols-2 gap-3"><Field label="Current age"><Input type="number" defaultValue="35" /></Field><Field label="Life expectancy"><Input type="number" defaultValue="90" /></Field></div></Stack></CardContent></Card><Stack gap="lg"><Card hatched><CardContent><Stack gap="sm"><ShieldCheck /><Text as="h3" type="heading-5">Your plan has a cushion</Text><Text as="p" type="heading-4">{money(15000)} / month</Text><Text type="body-muted">above the estimated saving needed. At retirement, your investments and provident funds could support about {money(spending)} a month in today’s money.</Text><Button variant="outline" size="sm">Compare with age 50</Button></Stack></CardContent></Card><Card><CardContent><Stack gap="md"><Text as="h3" type="heading-5">Big expenses on the way</Text>{[{ name: "Electric car", date: "Mar 2028", value: 1200000 }, { name: "Aarav’s education", date: "Jun 2032", value: 4000000 }, { name: "Home renovation", date: "Sep 2038", value: 2500000 }].map((item) => <Stack key={item.name} direction="row" align="center" gap="sm" className="border-b border-outline pb-3 last:border-0"><Stack grow><Text type="body-bold">{item.name}</Text><Text type="caption">{item.date}</Text></Stack><Text type="body-bold" className="tabular-nums">{money(item.value)}</Text></Stack>)}<Button variant="ghost" size="sm"><Plus /> Add future expense</Button></Stack></CardContent></Card></Stack></Grid>
      <Text type="caption" className="mt-4">These are approximate calculations. Taxes, changing returns and actual inflation can materially change the outcome.</Text>
    </PageState>
  </>;
}

export function CalculatorsPage({ state, query, go }: ScreenProps) {
  const selected = query.get("calculator") ?? "sip";
  const [monthly, setMonthly] = useState(25000);
  const [years, setYears] = useState(15);
  const [rate, setRate] = useState(12);
  const future = monthly * (((1 + rate / 1200) ** (years * 12) - 1) / (rate / 1200)) * (1 + rate / 1200);
  const calculators = [{ id: "sip", name: "SIP", description: "Regular monthly investing" }, { id: "emi", name: "Loan EMI", description: "Payment and total interest" }, { id: "goal", name: "Goal", description: "Monthly saving for a target" }, { id: "fire", name: "FIRE", description: "Financial independence" }, { id: "cagr", name: "CAGR", description: "Annualised return" }, { id: "inflation", name: "Inflation", description: "Future cost of today’s money" }, { id: "fd", name: "Fixed deposit", description: "Value at maturity" }, { id: "ppf", name: "PPF", description: "Long-term provident fund" }];
  return <>
    <PageHeader title="Calculators" description="Small, transparent what-if tools. Nothing is saved or added to your finances unless you choose it." />
    <PageState state={state}>
      <Grid columns="main-side" gap="lg" align="start"><Stack gap="lg"><Grid columns="up-to-4" gap="sm">{calculators.map((item) => <Button key={item.id} variant={selected === item.id ? "selectedHighlight" : "outline"} onClick={() => go(`/fincal/calculators?calculator=${item.id}`)}>{item.name}</Button>)}</Grid><Card hatched><CardContent><Stack gap="xl"><Stack direction="row" align="center" gap="sm"><Calculator /><div><Text as="h3" type="heading-5">{selected === "sip" ? "SIP calculator" : `${calculators.find((item) => item.id === selected)?.name} calculator`}</Text><Text type="caption">Explore the numbers; no account is needed.</Text></div></Stack>{selected === "sip" ? <><Field label="Monthly investment"><Input type="number" value={monthly} onChange={(event) => setMonthly(Number(event.target.value))} startIcon={<IndianRupee />} /></Field><Slider label="Investment period in years" value={[years]} onValueChange={([next = 0]) => setYears(next)} min={1} max={40} /><Stack direction="row" justify="between"><Text type="caption">Investment period</Text><Text type="body-bold">{years} years</Text></Stack><Slider label="Expected annual return" value={[rate]} onValueChange={([next = 0]) => setRate(next)} min={1} max={24} step={.25} /><Stack direction="row" justify="between"><Text type="caption">Expected return</Text><Text type="body-bold">{rate}% a year</Text></Stack></> : <EmptyCalculator name={calculators.find((item) => item.id === selected)?.name ?? "Finance"} />}</Stack></CardContent></Card></Stack><Stack gap="lg"><Card><CardContent><Stack gap="md"><Text type="label">Estimated value after {years} years</Text><Text as="p" type="heading-3" className="tabular-nums">about {money(Math.round(future))}</Text><div className="border-t border-outline pt-3"><Text type="body-muted">You invest {money(monthly * years * 12)}</Text><Text type="success">Estimated growth {money(Math.round(future - monthly * years * 12))}</Text></div><Text type="caption">Assumes monthly contributions and a constant annual return, compounded monthly. Actual returns vary.</Text></Stack></CardContent></Card><Card><CardContent><Stack gap="sm"><CircleHelp /><Text type="body-bold">Keep the assumptions visible</Text><Text type="body-muted">A calculator is only as useful as its inputs. Fincal labels estimated results and never treats them as guaranteed.</Text></Stack></CardContent></Card></Stack></Grid>
    </PageState>
  </>;
}

function EmptyCalculator({ name }: { name: string }) {
  return <><Field label="Amount"><Input type="number" defaultValue="500000" startIcon={<IndianRupee />} /></Field><Field label="Years"><Input type="number" defaultValue="10" /></Field><Field label="Annual rate (%)"><Input type="number" defaultValue="9" /></Field><Alert tone="info">This {name} preview demonstrates the shared calculator layout. Its production formula will live in fincal-core.</Alert></>;
}
