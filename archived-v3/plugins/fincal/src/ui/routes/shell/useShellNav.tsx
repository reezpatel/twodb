import { useMemo } from "react";
import { useLocation, useNavigate } from "../../lib/host-router";
import {
  LayoutDashboard,
  Receipt,
  Landmark,
  PiggyBank,
  Mail,
  Target,
  TrendingUp,
  Scale,
  Hourglass,
  BarChart3,
  Calculator,
  Settings,
  Wallet,
} from "lucide-react";
import type { SidebarItem, SidebarSectionData } from "@twodb/blocks";
import { useSpaces } from "../../lib/queries";
import { CALCULATORS } from "../../lib/calc";

/** Sub-pages of a section that should show as nested nav items (section path → children). */
const CALCULATOR_CHILDREN: { path: string; title: string }[] = (() => {
  const calcTitles: Record<string, string> = Object.fromEntries(CALCULATORS.map((c) => [c.id, c.title]));
  return [{ path: "finance-planning", title: "Finance planning" }, ...CALCULATORS.map((c) => ({ path: c.id, title: calcTitles[c.id]! }))];
})();

export const SECTIONS = [
  { path: "overview", title: "Overview", icon: LayoutDashboard },
  { path: "transactions", title: "Transactions", icon: Receipt },
  { path: "accounts", title: "Accounts & cards", icon: Landmark },
  { path: "budgets", title: "Budgets", icon: PiggyBank },
  { path: "envelopes", title: "Envelopes", icon: Mail },
  { path: "goals", title: "Goals", icon: Target },
  { path: "investments", title: "Investments", icon: TrendingUp },
  { path: "networth", title: "Net worth", icon: Scale },
  { path: "retirement", title: "Retirement", icon: Hourglass },
  { path: "analytics", title: "Analytics", icon: BarChart3 },
  { path: "calculators", title: "Calculators", icon: Calculator },
  { path: "settings", title: "Settings", icon: Settings },
];

/** Holding hook for the shell: spaces -> sections nav tree. Every member sees every space. Item ids are route paths. */
export function useShellNav() {
  const nav = useNavigate();
  const { pathname } = useLocation();
  const { data: spaces = [] } = useSpaces();

  const sections = useMemo<SidebarSectionData[]>(
    () => [
      { id: "fincal", label: "Fincal", items: [{ id: "/", label: "All spaces", icon: <Wallet /> }] },
      {
        id: "spaces",
        label: "Spaces",
        items: spaces.map((s): SidebarItem => ({
          id: `/s/${s.id}`,
          label: s.name,
          icon: <Wallet />,
          children: SECTIONS.map((x): SidebarItem => ({
            id: `/s/${s.id}/${x.path}`,
            label: x.title,
            icon: <x.icon />,
            ...(x.path === "calculators"
              ? { children: CALCULATOR_CHILDREN.map((c): SidebarItem => ({ id: `/s/${s.id}/calculators/${c.path}`, label: c.title })) }
              : {}),
          })),
        })),
      },
    ],
    [spaces],
  );

  // Every route id in the tree, any depth.
  const ids: string[] = [];
  const walk = (items: SidebarItem[]) => {
    for (const item of items) {
      ids.push(item.id);
      if (item.children) walk(item.children);
    }
  };
  for (const section of sections) walk(section.items ?? []);
  const activeId = ids
    .filter((id) => (id === "/" ? pathname === "/" : pathname === id || pathname.startsWith(id + "/")))
    .sort((a, b) => b.length - a.length)[0];
  return { sections, activeId, onSelect: (id: string) => nav(id) };
}
