import { PluginSurface } from "@twodb/blocks";
import { useEffect } from "react";
import { useNavigate } from "./lib/host-router";
import { FincalHostProvider } from "./lib/host";
import { bindApi } from "./lib/api";
import { HostRouter, NavigateProvider, basePathOf, bindNavigate, type RouterState } from "./lib/host-router";
import { SpaceProvider } from "./lib/space";
import { Shell } from "./routes/shell/Shell";
import { SpacesPage } from "./routes/spaces/SpacesPage";
import { OverviewPage } from "./routes/overview/OverviewPage";
import { TransactionsPage } from "./routes/transactions/TransactionsPage";
import { AccountsPage } from "./routes/accounts/AccountsPage";
import { BudgetsPage } from "./routes/budgets/BudgetsPage";
import { EnvelopesPage } from "./routes/envelopes/EnvelopesPage";
import { GoalsPage } from "./routes/goals/GoalsPage";
import { InvestmentsPage } from "./routes/investments/InvestmentsPage";
import { NetWorthPage } from "./routes/networth/NetWorthPage";
import { RetirementPage } from "./routes/retirement/RetirementPage";
import { AnalyticsPage } from "./routes/analytics/AnalyticsPage";
import { CalculatorsPage } from "./routes/calculators/CalculatorsPage";
import { FinancePlanPage } from "./routes/financeplan/FinancePlanPage";
import { SettingsPage } from "./routes/settings/SettingsPage";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

/**
 * Fincal as a console microfrontend. Same page tree as the standalone app — `/` (all spaces) and
 * `/s/:spaceId/<section>` — but the console owns the URL, identity and theme. The path arrives through
 * `context.routePath`; every data call is a plugin RPC through `context.call`.
 */
export function FincalApp({ context, search }: { context: ConsolePluginContext; search: string }) {
  bindApi(context);
  const navigate = bindNavigate(context);
  const state: RouterState = { pathname: normalize(context.routePath), search, basePath: basePathOf(context) };
  const section = sectionOf(state.pathname);

  return (
    <FincalHostProvider context={context}>
      <HostRouter state={state}>
        <NavigateProvider navigate={navigate}>
          <PluginSurface>
            <Shell>
              {section.spaceId ? (
                <SpaceProvider key={section.spaceId}>
                  {/* the legacy `<Route path="calculators" element={<Navigate to="finance-planning" replace />} />` */}
                  {section.section === "calculators" ? <Redirect to={`/s/${section.spaceId}/calculators/finance-planning`} /> : null}
                  <Section spaceId={section.spaceId} section={section.section === "calculators" ? "calculators/finance-planning" : section.section} />
                </SpaceProvider>
              ) : (
                <SpacesPage />
              )}
            </Shell>
          </PluginSurface>
        </NavigateProvider>
      </HostRouter>
    </FincalHostProvider>
  );
}

/** `/s/:spaceId/<section…>` → the Space and the section path (default `overview`, like the legacy index redirect). */
function sectionOf(pathname: string): { spaceId: string | null; section: string } {
  const m = /^\/s\/([^/]+)(?:\/(.*))?$/.exec(pathname);
  if (!m) return { spaceId: null, section: "" };
  return { spaceId: decodeURIComponent(m[1]), section: (m[2] ?? "").replace(/\/+$/, "") || "overview" };
}

function normalize(routePath: string | undefined): string {
  let p = routePath?.trim() || "/";
  if (!p.startsWith("/")) p = `/${p}`;
  return p.length > 1 ? p.replace(/\/+$/, "") || "/" : p;
}

/** Navigate once, in an effect, like react-router's `<Navigate replace>` (keeps the console URL truthful). */
function Redirect({ to }: { to: string }) {
  const nav = useNavigate();
  useEffect(() => {
    nav(to);
  }, [nav, to]);
  return null;
}

function Section({ spaceId, section }: { spaceId: string; section: string }) {
  // The legacy route table: the static `finance-planning` segment wins over the dynamic `:calcId`;
  // an unknown id falls back to the first calculator. The bare `calculators` path is redirected above.
  switch (section) {
    case "overview":
      return <OverviewPage />;
    case "transactions":
      return <TransactionsPage />;
    case "accounts":
      return <AccountsPage />;
    case "budgets":
      return <BudgetsPage />;
    case "envelopes":
      return <EnvelopesPage />;
    case "goals":
      return <GoalsPage />;
    case "investments":
      return <InvestmentsPage />;
    case "networth":
      return <NetWorthPage />;
    case "retirement":
      return <RetirementPage />;
    case "analytics":
      return <AnalyticsPage />;
    case "calculators/finance-planning":
      return <FinancePlanPage />;
    case "settings":
      return <SettingsPage />;
    default:
      if (section.startsWith("calculators/")) return <CalculatorsPage />;
      return <OverviewPage />;
  }
}
