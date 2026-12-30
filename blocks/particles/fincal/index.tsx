import { useState } from "react";
import { Button, EmptyState } from "../../src";
import { open, type Particle } from "../particle";
import { useToast } from "../parts/toasts";
import { AccountPage, AccountsPage, SuggestionsPage } from "./Accounts";
import { Dialogs } from "./Dialogs";
import { CalculatorsPage, PlanPage, PlansPage } from "./Future";
import { NetWorthPage } from "./Insights";
import { transactions as initialTransactions } from "./mock.tsx";
import { MonthPage } from "./MonthPage";
import { BudgetsPage, EnvelopesPage, GoalsPage } from "./Planning";
import { Shell } from "./Shell";
import { InvestmentPage, InvestmentsPage, LoansPage } from "./Wealth";
import { SettingsPage } from "./Settings";
import { TransactionsPage } from "./Transactions";
import { Fab } from "../../src";
import { Plus } from "lucide-react";
import type { Fixture, PersonId, ScreenProps } from "./types";

function View({ path }: { path: string }) {
  const [page = "/fincal", search = ""] = path.split("?");
  const query = new URLSearchParams(search);
  const [fixture, setFixture] = useState<Fixture>({ person: (query.get("person") as PersonId | null) ?? "all", transactions: initialTransactions, dismissed: [], accepted: [], transactionAdded: false, reconciled: false });
  const person = (query.get("person") as PersonId | null) ?? "all";
  if (fixture.person !== person) setFixture((current) => ({ ...current, person }));
  const toast = useToast();
  const state = query.get("state");
  const dialog = query.get("dialog");
  const go = (next: string) => open(next);
  const openDialog = (next: string | null) => { const q = new URLSearchParams(query); if (next) q.set("dialog", next); else q.delete("dialog"); open(`${page}${q.size ? `?${q}` : ""}`); };
  const update = (change: (fixture: Fixture) => Fixture) => setFixture((current) => change(current));
  const props: ScreenProps = { state, dialog, query, fixture, update, go, openDialog, toast };
  let content;
  if (page === "/fincal" || page === "/fincal/") content = <MonthPage {...props} />;
  else if (page === "/fincal/home" || page === "/fincal/net-worth" || page === "/fincal/spending") content = <NetWorthPage {...props} />;
  else if (page === "/fincal/transactions") content = <div className="relative min-h-full flex-1"><TransactionsPage {...props} /><Fab label="Add transaction" icon={<Plus />} placement="container" onClick={() => openDialog("transaction")} /></div>;
  else if (page.startsWith("/fincal/transactions/")) { const next = new URLSearchParams(query); next.set("transaction", page.split("/")[3] ?? "t1"); content = <div className="relative min-h-full flex-1"><TransactionsPage {...{ ...props, query: next }} /><Fab label="Add transaction" icon={<Plus />} placement="container" onClick={() => openDialog("transaction")} /></div>; }
  else if (page === "/fincal/suggestions") content = <SuggestionsPage {...props} />;
  else if (page === "/fincal/accounts") content = <AccountsPage {...props} />;
  else if (page.startsWith("/fincal/accounts/")) content = <AccountPage {...{ ...props, query: new URLSearchParams({ ...Object.fromEntries(query), account: page.split("/")[3] ?? "icici" }) }} />;
  else if (page === "/fincal/budgets") content = <BudgetsPage {...props} />;
  else if (page === "/fincal/envelopes") content = <EnvelopesPage {...props} />;
  else if (page === "/fincal/goals") content = <GoalsPage {...props} />;
  else if (page === "/fincal/investments") content = <InvestmentsPage {...props} />;
  else if (page.startsWith("/fincal/investments/")) content = <InvestmentPage {...props} />;
  else if (page === "/fincal/loans") content = <LoansPage {...props} />;
  else if (page.startsWith("/fincal/loans/")) { const next = new URLSearchParams(query); next.set("routeLoan", page.split("/")[3] ?? "home"); content = <LoansPage {...{ ...props, query: next }} />; }
  else if (page === "/fincal/plans") content = <PlansPage {...props} />;
  else if (page.startsWith("/fincal/plans/")) content = <PlanPage {...props} />;
  else if (page === "/fincal/calculators") content = <CalculatorsPage {...props} />;
  else if (page.startsWith("/fincal/settings")) content = <SettingsPage {...{ ...props, query: new URLSearchParams({ ...Object.fromEntries(query), section: page.split("/")[3] ?? "general" }) }} />;
  else content = <EmptyState title="This Fincal screen does not exist" description="Choose a real route from the screen selector." action={<Button onClick={() => go("/fincal")}>This month</Button>} />;
  return <Shell page={page} fixture={fixture}><div key={page} className="contents">{content}</div><Dialogs {...props} closeDialog={() => openDialog(null)} /></Shell>;
}

const group = (name: string, screens: [path: string, label: string][]) => screens.map(([path, label]) => ({ path: `/fincal${path}`, label, group: name }));

export const fincal: Particle = {
  id: "fincal", name: "Fincal", View,
  screens: [
    ...group("Home", [
      ["/home", "Home · wealth and spending"],
      ["/home?state=loading", "Loading home"],
    ]),
    ...group("This month", [
      ["", "Household month overview"],
      ["?person=arjun", "Arjun’s personal view"],
      ["?state=loading", "Loading the month"],
      ["?state=empty", "A new household"],
      ["?state=error", "Could not load"],
      ["?state=offline", "Offline with saved data"],
    ]),
    ...group("Transactions", [
      ["/transactions", "Searchable household ledger"],
      ["/transactions?month=2026-11", "Past transactions · November"],
      ["/transactions?month=all", "All-time transaction history"],
      ["/transactions?kind=expense&owner=arjun", "Filtered expenses"],
      ["/transactions?q=nothing", "No matching transactions"],
      ["/transactions?dialog=transaction", "Quick-add transaction"],
      ["/transactions?dialog=transaction&kind=transfer", "Transfer between accounts"],
      ["/transactions?transaction=t1", "Right drawer · receipt and fields"],
      ["/transactions?transaction=t1&dialog=transaction", "Edit from transaction drawer"],
      ["/transactions?state=empty", "No transactions yet"],
    ]),
    ...group("Review", [
      ["/suggestions", "Compact review list"],
      ["/suggestions?review=rent", "Right drawer · review repeating payment"],
      ["/suggestions?review=transfer", "Right drawer · incoming transfer"],
      ["/suggestions?state=empty", "All caught up"],
    ]),
    ...group("Accounts", [
      ["/accounts", "All accounts and cards"],
      ["/accounts?dialog=account", "Add an account"],
      ["/accounts/icici", "Account with reconciled-period warning"],
      ["/accounts/icici?tab=allocations", "Account · envelope and goal allocations"],
      ["/accounts/icici?tab=allocations&allocation=holiday", "Right drawer · envelope allocation"],
      ["/accounts/icici?tab=allocations&allocation=car", "Right drawer · goal allocation"],
      ["/accounts/icici?dialog=reconcile", "Reconcile · enter bank balance"],
      ["/accounts/icici?dialog=reconcile&step=difference", "Reconcile · inspect the difference"],
      ["/accounts?state=empty", "No accounts yet"],
      ["/accounts?state=loading", "Loading accounts"],
    ]),
    ...group("Budgets and envelopes", [
      ["/budgets", "Monthly category budgets"],
      ["/budgets?dialog=budget", "Create a budget"],
      ["/budgets?state=empty", "No budgets yet"],
      ["/envelopes", "Money set aside"],
      ["/envelopes?selected=holiday", "Right drawer · envelope details"],
      ["/envelopes?dialog=move-money", "Move between envelopes"],
      ["/envelopes?dialog=envelope", "Create an envelope"],
    ]),
    ...group("Goals", [
      ["/goals", "Targets and monthly pace"],
      ["/goals?selected=car", "Right drawer · goal details"],
      ["/goals?dialog=goal", "Create a goal"],
      ["/goals?dialog=contribution", "Add a contribution"],
      ["/goals?state=empty", "No goals yet"],
    ]),
    ...group("Investments", [
      ["/investments", "Holdings at closing prices"],
      ["/investments/nifty", "One holding and its activity"],
      ["/investments?dialog=trade", "Record a buy or sell"],
      ["/investments?state=empty", "No holdings yet"],
      ["/investments?state=offline", "Last synced prices offline"],
    ]),
    ...group("Loans", [
      ["/loans", "Balances and monthly EMIs"],
      ["/loans?loan=home", "Right drawer · loan details"],
      ["/loans/home?dialog=extra-payment", "Try an extra payment"],
      ["/loans?dialog=loan", "Add a loan"],
      ["/loans?state=empty", "No loans"],
    ]),
    ...group("Insights", [
      ["/net-worth", "Legacy route · Home"],
    ]),
    ...group("Future", [
      ["/plans", "Retirement scenarios"],
      ["/plans/retirement", "Interactive financial plan"],
      ["/plans?dialog=plan", "Create a financial plan"],
      ["/calculators", "SIP calculator"],
      ["/calculators?calculator=emi", "Loan calculator layout"],
    ]),
    ...group("Settings", [
      ["/settings", "Household, members and privacy"],
      ["/settings/categories", "Shared categories"],
      ["/settings/payees", "Payees and defaults"],
      ["/settings/repeating", "Repeating payments"],
      ["/settings/export", "CSV and Excel export"],
    ]),
  ],
};
