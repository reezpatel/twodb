import { ArrowLeftRight, Bot, Calculator, CalendarDays, CircleUser, Eye, EyeOff, Goal, Landmark, LayoutDashboard, LayoutGrid, ListFilter, Plus, ReceiptText, Settings, Target, TrendingUp, WalletCards } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { Alert, Fab, IconButton, MenuButton, MobileBottomNav, Page, Select, SidebarShell, Stack, useLargeViewport } from "@twodb/blocks";
import { useFincal } from "./context.tsx";
import { useTabs } from "./parts/close.ts";
import { AsideContext } from "./parts/Aside.tsx";
import { PERIODS, periodShortLabel } from "./lib/period.ts";

const groups = [
  { id: "everyday", label: "Everyday", items: [
    { path: "", label: "Home", icon: <LayoutDashboard /> },
    { path: "/finora", label: "Finora", icon: <Bot /> },
    { path: "/month", label: "This month", icon: <LayoutDashboard /> },
    { path: "/transactions", label: "Transactions", icon: <ArrowLeftRight /> },
    { path: "/suggestions", label: "Review", icon: <ReceiptText /> },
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
const labels: Record<string, string> = { home: "Home", finora: "Finora", month: "This month", more: "More", transactions: "Transactions", suggestions: "Review", accounts: "Accounts", budgets: "Budgets", envelopes: "Envelopes", goals: "Goals", investments: "Investments", loans: "Loans", plans: "Financial plans", calculators: "Calculators", settings: "Settings" };

export function Shell({ suffix, above, notice, links, hidden, onHidden, onDialog, children }: {
  suffix: string; above?: ReactNode; notice?: ReactNode;
  links?: { id: string; label: string; icon: ReactNode; onSelect: () => void }[];
  hidden: boolean; onHidden: () => void; onDialog: (dialog: string, id?: string) => void; children: ReactNode;
}) {
  const { base, start, members, person, setPerson, openAccount, offline, period, setPeriod } = useFincal();
  const navigate = useNavigate();
  const tab = useTabs(base);
  const large = useLargeViewport();
  const [aside, setAside] = useState<HTMLElement | null>(null);
  const first = suffix.split("/").filter(Boolean)[0] ?? "";
  const title = labels[first] ?? "Home";
  useEffect(() => { document.title = `${title} · Fincal`; }, [title]);
  const sections = groups.map((g) => ({ ...g, items: g.items.map((item) => ({ ...item, id: item.path || "/", badge: item.path === "/suggestions" && start.waiting ? start.waiting : undefined })) }));
  const active = sections.flatMap((g) => g.items).filter((item) => item.id !== "/" && suffix.startsWith(item.id)).sort((a, b) => b.id.length - a.id.length)[0]?.id ?? "/";
  // Where there is no base, Home is "/": an empty address would stay on the current page.
  const go = (path: string) => void navigate(`${path === "/" ? base || "/" : `${base}${path}`}${window.location.search}`);
  // On a phone: the places used every day around Finora. The sidebar keeps all of them.
  const place = (id: string, label: string, icon: ReactNode) => ({ id, label, icon, active: id === "/" ? !first : active === id, onSelect: () => tab(id) });
  const main = [
    place("/", "Home", <LayoutDashboard />),
    place("/month", "This month", <CalendarDays />),
    { ...place("/finora", "Finora", <Bot />), prominent: true },
    place("/transactions", "Transactions", <ArrowLeftRight />),
    // Every other place is listed on "More".
    { ...place("/more", "More", <LayoutGrid />), active: !!first && !["home", "month", "finora", "transactions"].includes(first), badge: start.waiting },
  ];
  const fab = fabFor(suffix);
  return <AsideContext.Provider value={aside}><SidebarShell
    // Only the page scrolls.
    contentScroll="hidden"
    aside={<div ref={setAside} className="contents" />}
    sidebar={{
      title: "Fincal", defaultWidth: 280,
      toolbar: <Select aria-label="View finances for" value={person ?? "all"} onValueChange={(value) => setPerson(value === "all" ? null : value)} options={[{ value: "all", label: "Household · everyone" }, ...members.map((p) => ({ value: p.user as string, label: p.name }))]} />,
      sections, activeId: active,
      footerItems: [
        { id: "/settings", label: "Settings", icon: <Settings /> },
        ...(links ?? []).map((item) => ({ id: `account:${item.id}`, label: item.label, icon: item.icon })),
        ...(!links && openAccount ? [{ id: "account", label: "Workspaces and sync", icon: <CircleUser /> }] : []),
      ],
      onSelect: (item) => item.id.startsWith("account:") ? links?.find((l) => `account:${l.id}` === item.id)?.onSelect() : item.id === "account" ? openAccount?.() : go(item.id),
    }}
    way={[{ label: "Fincal", href: base || "/", onOpen: () => go("/") }, { label: title }]}
    actions={<><MenuButton label="Financial period" variant="ghost" size="sm" items={PERIODS.map((item) => ({ id: item.value, label: periodShortLabel(item.value), onSelect: () => setPeriod(item.value) }))}>{periodShortLabel(period)}</MenuButton><IconButton label={hidden ? "Show amounts" : "Hide amounts"} onClick={onHidden}>{hidden ? <EyeOff /> : <Eye />}</IconButton></>}
  >
    <Stack gap="md">
      {above}
      {offline ? <Alert tone="warning" icon layout="banner">You are offline. Transactions, balances, plans and reports use this device’s encrypted copy and sync when the network returns.</Alert> : null}
      {notice}
    </Stack>
    <div className="relative flex min-h-0 flex-1 flex-col">
      <Page as="div" width="wide" padding={first === "more" ? "none" : "md"} className={`${fab ? "pb-20" : ""} ${hidden ? "[&_.tabular-nums]:blur-sm [&_.tabular-nums]:select-none" : ""}`}>{children}</Page>
      {fab ? <Fab label={fab.label} icon={<Plus />} placement="container" onClick={() => onDialog(fab.dialog, fab.id)}>{fab.label}</Fab> : null}
    </div>
    {large ? null : <MobileBottomNav label="Fincal navigation" variant="docked" size="md" items={main} />}
  </SidebarShell></AsideContext.Provider>;
}

/** What the one button adds, or does, on this page. */
function fabFor(suffix: string): { label: string; dialog: string; id?: string } | null {
  const [first = "", id] = suffix.split("/").filter(Boolean);
  if (["more", "finora", "plans", "calculators", "settings"].includes(first)) return null;
  if (first === "accounts" && !id) return { label: "Add account", dialog: "account" };
  if (first === "budgets") return { label: "New budget", dialog: "budget" };
  if (first === "envelopes") return { label: "New envelope", dialog: "envelope" };
  if (first === "goals") return { label: "New goal", dialog: "goal" };
  if (first === "investments") return id ? { label: "Record activity", dialog: "trade", id } : { label: "Add investment", dialog: "holding" };
  if (first === "loans") return { label: "Add loan", dialog: "loan" };
  return { label: "Add transaction", dialog: "transaction" };
}
