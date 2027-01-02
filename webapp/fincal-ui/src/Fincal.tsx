import { HostProvider, ToastProvider, useAnyHost, useToasts } from "@twodb/app-kit";
import type { Me } from "@twodb/app-kit/lib";
import { useQueryClient } from "@tanstack/react-query";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { changed, useRead } from "./parts/data.ts";
import { useClose, useHistory } from "./parts/close.ts";
import { FincalProvider } from "./context.tsx";
import { Loading, Problem } from "./parts/show.tsx";
import { Shell } from "./Shell.tsx";
import { MonthPage } from "./pages/MonthPage.tsx";
import { HomePage } from "./pages/HomePage.tsx";
import { TransactionsPage } from "./pages/TransactionsPage.tsx";
import { AccountsPage } from "./pages/AccountsPage.tsx";
import { PlanningPage } from "./pages/PlanningPage.tsx";
import { SuggestionsPage } from "./pages/SuggestionsPage.tsx";
import { WealthPage } from "./pages/WealthPage.tsx";
import { PlansPage } from "./pages/PlansPage.tsx";
import { SettingsPage } from "./pages/SettingsPage.tsx";
import { MorePage } from "./pages/MorePage.tsx";
import { FinoraPage } from "./pages/FinoraPage.tsx";
import { Dialogs } from "./parts/Dialogs.tsx";
import type { Host } from "./host.ts";
import type { Who } from "./api/fincal.ts";
import { monthBounds } from "./lib/format.ts";
import { readPeriod, writePeriod, periodBounds, type Period } from "./lib/period.ts";

export interface FincalProps {
  host: Host;
  me: Me;
  base?: string;
  above?: ReactNode;
  notice?: ReactNode;
  links?: { id: string; label: string; icon: ReactNode; onSelect: () => void }[];
  phone?: boolean;
  offline?: boolean;
  openAccount?: () => void;
}

export function Fincal({ host, me, base = "", above, notice, links, phone = false, offline = false, openAccount }: FincalProps) {
  return <HostProvider host={host}><ToastProvider><Frame {...{ me, base, above, notice, links, phone, offline, openAccount }} /></ToastProvider></HostProvider>;
}
function Frame({ me, base = "", above, notice, links, phone, offline, openAccount }: Omit<FincalProps, "host">) {
  const host = useAnyHost() as Host;
  const queryClient = useQueryClient();
  const start = useRead("start", "fincal.start", {});
  const members = useRead("members", "kernel.members", {});
  const location = useLocation();
  const navigate = useNavigate();
  useHistory(base);
  const close = useClose();
  const { toast } = useToasts();
  const [hidden, setHidden] = useState(false);
  const params = new URLSearchParams(location.search);
  const person = params.get("person");
  const who: Who = person ? { Person: { user: person } } : "Household";
  const [period, setPeriodState] = useState<Period>(() => {
    if (params.has("month") && !params.has("period")) return "last";
    return readPeriod(location.search);
  });
  const setPeriod = (value: Period) => {
    writePeriod(value);
    setPeriodState(value);
    const next = new URLSearchParams(location.search);
    next.set("period", value);
    next.delete("month");
    void navigate(`${location.pathname}?${next}`);
  };
  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(location.search);
    if (value) next.set(key, value); else next.delete(key);
    void navigate(`${location.pathname}${next.size ? `?${next}` : ""}`);
  };
  const openDialog = (dialog: string, id?: string) => {
    const next = new URLSearchParams(location.search);
    next.set("dialog", dialog);
    if (id) next.set("id", id); else next.delete("id");
    void navigate(`${location.pathname}?${next}`);
  };
  const closeDialog = async () => {
    const next = new URLSearchParams(location.search);
    next.delete("dialog"); next.delete("id");
    close(`${location.pathname}${next.size ? `?${next}` : ""}`);
    await changed(queryClient, "accounts", "transactions", "planning", "wealth", "reports", "suggestions", "settings");
    await queryClient.invalidateQueries({ queryKey: ["members"] });
    await queryClient.invalidateQueries({ queryKey: ["transaction"] });
    await queryClient.invalidateQueries({ queryKey: ["holding"] });
    await queryClient.invalidateQueries({ queryKey: ["plans"] });
  };
  const client = queryClient;
  useEffect(() => host.onChange((areas) => { for (const area of areas) void client.invalidateQueries({ queryKey: [area] }); }), [client, host]);
  const earliest = start.data?.earliest_day ?? undefined;
  const range = useMemo(() => {
    const legacy = params.get("month");
    if (legacy && !params.has("period") && /^\d{4}-\d{2}$/.test(legacy)) {
      const bounds = monthBounds(legacy);
      return { ...periodBounds("last"), month: legacy, firstMonth: legacy, lastMonth: legacy, firstDay: bounds.first, lastDay: bounds.last };
    }
    return periodBounds(period, earliest);
  }, [period, earliest, location.search]);
  const month = range.month;
  if (start.error) return <Problem error={start.error} retry={() => void start.refetch()} />;
  if (!start.data || !members.data) return <Loading />;
  const names = new Map(members.data.map((p) => [p.user as string, p.name]));
  const ctx = {
    host,
    me, start: start.data, members: members.data, who, person,
    setPerson: (user: string | null) => setParam("person", user), base, month, period, range, setPeriod,
    nameOf: (id: string | null) => id ? names.get(id) ?? "Former member" : "Household",
    phone: !!phone, offline: !!offline, openAccount, openDialog,
  };
  const suffix = location.pathname.startsWith(base) ? location.pathname.slice(base.length) || "/" : location.pathname;
  return <FincalProvider {...ctx}>
    <Shell suffix={suffix} above={above} notice={notice} links={links} hidden={hidden} onHidden={() => setHidden(!hidden)} onDialog={openDialog}>
      <Routes>
        <Route index element={<HomePage />} />
        <Route path="home" element={<HomePage />} />
        <Route path="month" element={<MonthPage />} />
        <Route path="finora" element={<FinoraPage />} />
        <Route path="more" element={<MorePage links={links} openAccount={openAccount} />} />
        <Route path="transactions" element={<TransactionsPage />} />
        <Route path="transactions/:id" element={<TransactionsPage />} />
        <Route path="accounts" element={<AccountsPage />} />
        <Route path="accounts/:id" element={<AccountsPage />} />
        <Route path="suggestions" element={<SuggestionsPage />} />
        {["budgets", "envelopes", "goals"].map((kind) => <Route key={kind} path={kind} element={<PlanningPage kind={kind as "budgets" | "envelopes" | "goals"} />} />)}
        <Route path="investments" element={<WealthPage kind="investments" />} />
        <Route path="investments/:id" element={<WealthPage kind="investments" />} />
        <Route path="loans" element={<WealthPage kind="loans" />} />
        <Route path="loans/:id" element={<WealthPage kind="loans" />} />
        <Route path="plans" element={<PlansPage />} />
        <Route path="plans/:id" element={<PlansPage />} />
        <Route path="calculators" element={<PlansPage calculators />} />
        <Route path="calculators/:name" element={<PlansPage calculators />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="settings/:part" element={<SettingsPage />} />
        <Route path="net-worth" element={<Navigate to={`${base}/home${location.search}`} replace />} />
        <Route path="spending" element={<Navigate to={`${base}/home${location.search}`} replace />} />
        <Route path="*" element={<Navigate to={`${base || "/"}${location.search}`} replace />} />
      </Routes>
    </Shell>
    <Dialogs dialog={params.get("dialog")} id={params.get("id")} close={() => void closeDialog()} toast={(message) => toast(message)} />
  </FincalProvider>;
}
