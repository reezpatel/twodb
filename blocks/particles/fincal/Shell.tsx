import { ArrowLeftRight, Calculator, Eye, EyeOff, Goal, Landmark, LayoutDashboard, ListFilter, Plus, ReceiptText, Settings, Target, TrendingUp, WalletCards } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Fab, IconButton, MenuButton, Page, Select, SidebarShell } from "../../src";
import { open } from "../particle";
import { Toasts } from "../parts/toasts";
import { people } from "./mock.tsx";
import { periodIn, PERIODS, periodShortLabel, writePeriod, type Period } from "./period";
import type { Fixture } from "./types";

const root = "/fincal";
const groups = [
  { id: "everyday", label: "Everyday", items: [
    { path: "", label: "Home", icon: <LayoutDashboard /> },
    { path: "/month", label: "This month", icon: <LayoutDashboard /> },
    { path: "/transactions", label: "Transactions", icon: <ArrowLeftRight /> },
    { path: "/suggestions", label: "Review", icon: <ReceiptText />, badge: 4 },
    { path: "/accounts", label: "Accounts", icon: <WalletCards /> },
  ] },
  { id: "planning", label: "Planning", items: [
    { path: "/budgets", label: "Budgets", icon: <ListFilter /> },
    { path: "/envelopes", label: "Envelopes", icon: <Landmark /> },
    { path: "/goals", label: "Goals", icon: <Goal /> },
  ] },
  { id: "wealth", label: "Wealth", items: [
    { path: "/investments", label: "Investments", icon: <TrendingUp /> },
    { path: "/loans", label: "Loans", icon: <Landmark /> },
  ] },
  { id: "future", label: "Look ahead", items: [
    { path: "/plans", label: "Financial plans", icon: <Target /> },
    { path: "/calculators", label: "Calculators", icon: <Calculator /> },
  ] },
];

/** The app owns its navigation. The future hub ribbon and workspace picker stay outside the particle. */
export function Shell({ page, fixture, children }: { page: string; fixture: Fixture; children: ReactNode }) {
  const [hidden, setHidden] = useState(false);
  const period = periodIn(page.split("?")[1] ?? "");
  const setPeriod = (next: Period) => {
    writePeriod(next);
    const q = new URLSearchParams(window.location.hash.split("?")[1]);
    q.set("period", next);
    q.delete("month");
    open(`${page.split("?")[0]}?${q}`);
  };
  const sections = groups.map((group) => ({ ...group, items: group.items.map((item) => ({ ...item, id: `${root}${item.path}` })) }));
  const active = sections.flatMap((group) => group.items).filter((item) => item.id !== root && page.startsWith(item.id)).sort((a, b) => b.id.length - a.id.length)[0]?.id ?? root;
  const breadcrumbTitle = page === root || page === `${root}/` || page === "/fincal/home" ? "Home" : page.split("/")[2]?.replaceAll("-", " ").replace(/^./, (letter) => letter.toUpperCase()) ?? "Home";
  const accountName = page.startsWith("/fincal/accounts/") ? page.split("/")[3] === "icici" ? "Joint savings" : page.split("/")[3] === "hdfc" ? "Everyday account" : "Account" : undefined;
  const add = () => open(`${page}${page.includes("?") ? "&" : "?"}dialog=transaction`);
  return <Toasts><SidebarShell
    sidebar={{
      title: "Fincal", defaultWidth: 280,
      toolbar: <Select aria-label="View finances for" value={fixture.person} onValueChange={(person) => { const q = new URLSearchParams(window.location.hash.split("?")[1]); if (person === "all") q.delete("person"); else q.set("person", person); open(`${page}${q.size ? `?${q}` : ""}`); }} options={[{ value: "all", label: "Household · everyone" }, ...people.map((item) => ({ value: item.id, label: item.name }))]} />,
      sections,
      activeId: active, onSelect: (item) => open(item.id),
      footerItems: [{ id: `${root}/settings`, label: "Settings", icon: <Settings /> }],
    }}
    way={[{ label: "Fincal", href: `#${root}` }, ...(accountName ? [{ label: "Accounts", href: "#/fincal/accounts" }, { label: accountName }] : [{ label: breadcrumbTitle }])]}
    actions={<><MenuButton label="Financial period" variant="ghost" size="sm" items={PERIODS.map((item) => ({ id: item.value, label: periodShortLabel(periodIn(`period=${item.value}`)), onSelect: () => setPeriod(item.value) }))}>{periodShortLabel(period)}</MenuButton><IconButton label={hidden ? "Show amounts" : "Hide amounts"} onClick={() => setHidden(!hidden)}>{hidden ? <EyeOff /> : <Eye />}</IconButton></>}
  ><div className="relative flex min-h-0 flex-1 flex-col"><Page as="div" width="wide" className={hidden ? "[&_.tabular-nums]:blur-sm [&_.tabular-nums]:select-none" : undefined}>{children}</Page>{page === "/fincal/transactions" ? null : <Fab label="Add transaction" icon={<Plus />} placement="container" onClick={add} />}</div></SidebarShell></Toasts>;
}
