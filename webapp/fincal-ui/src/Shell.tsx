import { ArrowLeftRight, Calculator, CircleUser, Eye, EyeOff, Goal, Landmark, LayoutDashboard, ListFilter, Plus, ReceiptText, Settings, Target, TrendingUp, WalletCards } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { Alert, Fab, IconButton, MenuButton, Page, Select, SidebarShell, Stack } from "@twodb/blocks";
import { useFincal } from "./context.tsx";
import { PERIODS, periodShortLabel } from "./lib/period.ts";

const groups = [
  { id: "everyday", label: "Everyday", items: [
    { path: "", label: "Home", icon: <LayoutDashboard /> },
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
const labels: Record<string, string> = { home: "Home", transactions: "Transactions", suggestions: "Review", accounts: "Accounts", budgets: "Budgets", envelopes: "Envelopes", goals: "Goals", investments: "Investments", loans: "Loans", plans: "Financial plans", calculators: "Calculators", settings: "Settings" };

export function Shell({ suffix, above, notice, links, hidden, onHidden, onAdd, children }: {
  suffix: string; above?: ReactNode; notice?: ReactNode;
  links?: { id: string; label: string; icon: ReactNode; onSelect: () => void }[];
  hidden: boolean; onHidden: () => void; onAdd: () => void; children: ReactNode;
}) {
  const { base, start, members, person, setPerson, openAccount, offline, period, setPeriod } = useFincal();
  const navigate = useNavigate();
  const first = suffix.split("/").filter(Boolean)[0] ?? "";
  const title = labels[first] ?? "Home";
  useEffect(() => { document.title = `${title} · Fincal`; }, [title]);
  const sections = groups.map((g) => ({ ...g, items: g.items.map((item) => ({ ...item, id: item.path || "/", badge: item.path === "/suggestions" && start.waiting ? start.waiting : undefined })) }));
  const active = sections.flatMap((g) => g.items).filter((item) => item.id !== "/" && suffix.startsWith(item.id)).sort((a, b) => b.id.length - a.id.length)[0]?.id ?? "/";
  const go = (path: string) => void navigate(`${base}${path === "/" ? "" : path}${window.location.search}`);
  return <SidebarShell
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
      <Page as="div" width="wide" className={hidden ? "[&_.tabular-nums]:blur-sm [&_.tabular-nums]:select-none" : undefined}>{children}</Page>
      <Fab label="Add transaction" icon={<Plus />} placement="container" onClick={onAdd} />
    </div>
  </SidebarShell>;
}
