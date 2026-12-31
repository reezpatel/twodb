import { createContext, useContext } from "react";
import type { ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import type { Me, Member } from "@twodb/app-kit/lib";
import type { Overview, Who } from "./api/fincal.ts";
import type { Period, PeriodBounds } from "./lib/period.ts";
import type { Host } from "./host.ts";

export interface FincalContext {
  host: Host;
  me: Me;
  start: Overview;
  members: Member[];
  who: Who;
  person: string | null;
  setPerson: (user: string | null) => void;
  base: string;
  month: string;
  period: Period;
  range: PeriodBounds;
  setPeriod: (period: Period) => void;
  nameOf: (id: string | null) => string;
  phone: boolean;
  offline: boolean;
  openAccount?: () => void;
  openDialog: (dialog: string, id?: string) => void;
}
const Context = createContext<FincalContext | null>(null);
export const useFincal = () => useContext(Context)!;

export function FincalProvider({ children, ...value }: FincalContext & { children: ReactNode }) {
  return <Context value={value}>{children}</Context>;
}

/** Routing stays in one place so both the hub and native shell behave identically. */
export function useFincalNavigation(base: string) {
  const navigate = useNavigate();
  const location = useLocation();
  const query = new URLSearchParams(location.search);
  const person = query.get("person");
  const set = (key: string, value: string | null) => {
    const next = new URLSearchParams(location.search);
    if (value) next.set(key, value); else next.delete(key);
    void navigate(`${location.pathname}${next.size ? `?${next}` : ""}`, { replace: true });
  };
  const path = location.pathname.startsWith(base) ? location.pathname.slice(base.length) || "/" : location.pathname;
  return { path, query, person, set, go: (suffix: string) => void navigate(`${base}${suffix}${location.search}`), relative: path };
}
