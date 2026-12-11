import { PluginSurface } from "@twodb/blocks";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { Navigate, Route, Routes, useParams } from "react-router";
import { bindApi } from "./lib/api";
import { HostRouter } from "./lib/host-router";
import { TactickHostProvider } from "./lib/host";
import { MembersProvider } from "./lib/members";
import { Shell } from "./routes/shell/Shell";
import { ProjectsPage } from "./routes/projects/ProjectsPage";
import { ProjectLayout } from "./routes/project/ProjectLayout";
import { TicketsPage } from "./routes/tickets/TicketsPage";
import { TicketPage } from "./routes/ticket/TicketPage";
import { EpicsPage } from "./routes/epics/EpicsPage";
import { EpicDetailPage } from "./routes/epics/EpicDetailPage";
import { MilestonesPage } from "./routes/milestones/MilestonesPage";
import { MilestoneDetailPage } from "./routes/milestones/MilestoneDetailPage";
import { DocsPage } from "./routes/docs/DocsPage";
import { DashboardsPage } from "./routes/dashboards/DashboardsPage";
import { SettingsPage } from "./routes/settings/SettingsPage";
import { InboxPage } from "./routes/inbox/InboxPage";
import { MyWorkPage } from "./routes/inbox/MyWorkPage";
import { PublicSharePage } from "./routes/share/PublicSharePage";

/**
 * Tactick as a console microfrontend. Same route tree as the standalone TwoPlan webapp, but the console owns the
 * URL, identity and theme. The path arrives through `context.routePath` (via HostRouter); every data call is a
 * plugin RPC through `context.call`.
 */
export function App({ context }: { context: ConsolePluginContext }) {
  bindApi(context);
  return (
    <TactickHostProvider context={context}>
      <MembersProvider>
        <HostRouter context={context}>
          <PluginSurface>
            <Routes>
              <Route path="/share/:token" element={<PublicSharePage />} />
              <Route element={<Shell />}>
                <Route index element={<ProjectsPage />} />
                <Route path="my" element={<MyWorkPage />} />
                <Route path="inbox" element={<InboxPage />} />
                <Route path="t/:ident" element={<TicketRedirect />} />
                <Route path="p/:key" element={<ProjectLayout />}>
                  <Route index element={<Navigate to="tickets" replace />} />
                  <Route path="tickets" element={<TicketsPage />} />
                  <Route path="t/:ident" element={<TicketPage />} />
                  <Route path="epics" element={<EpicsPage />} />
                  <Route path="epics/:id" element={<EpicDetailPage />} />
                  <Route path="milestones" element={<MilestonesPage />} />
                  <Route path="milestones/:id" element={<MilestoneDetailPage />} />
                  <Route path="docs" element={<DocsPage />} />
                  <Route path="docs/:id" element={<DocsPage />} />
                  <Route path="dashboards" element={<DashboardsPage />} />
                  <Route path="dashboards/:id" element={<DashboardsPage />} />
                  <Route path="settings" element={<SettingsPage />} />
                  <Route path="settings/:section" element={<SettingsPage />} />
                </Route>
              </Route>
            </Routes>
          </PluginSurface>
        </HostRouter>
      </MembersProvider>
    </TactickHostProvider>
  );
}

/** /t/PLAN-12 -> /p/PLAN/t/PLAN-12 (so the project context loads). */
function TicketRedirect() {
  const { ident = "" } = useParams();
  return <Navigate to={`/p/${ident.split("-")[0]}/t/${ident}`} replace />;
}
