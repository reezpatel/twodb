import { PluginSurface } from "@twodb/blocks";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { Navigate, Route, Routes, useParams } from "react-router";
import { bindApi } from "./lib/api";
import { HostRouter } from "./lib/host-router";
import { TactickHostProvider } from "./lib/host";
import { MembersProvider } from "./lib/members";
import { Shell } from "./routes/shell/Shell";
import { BoardsPage } from "./routes/boards/BoardsPage";
import { BoardLayout } from "./routes/board/BoardLayout";
import { TicketsPage } from "./routes/tickets/TicketsPage";
import { TicketPage } from "./routes/ticket/TicketPage";
import { SettingsPage } from "./routes/settings/SettingsPage";
import { SmartListPage } from "./routes/smart/SmartListPage";
import { CalendarPage } from "./routes/calendar/CalendarPage";
import { HabitsPage } from "./routes/habits/HabitsPage";
import { WorkspaceSettingsPage } from "./routes/workspace/WorkspaceSettingsPage";

/** Small, board-only route tree. The console owns identity, theme and the URL. */
export function App({ context }: { context: ConsolePluginContext }) {
  bindApi(context);
  return (
    <TactickHostProvider context={context}>
      <MembersProvider>
        <HostRouter context={context}>
          <PluginSurface>
            <Routes>
              <Route element={<Shell />}>
                <Route index element={<BoardsPage />} />
                <Route path="smart/:smart" element={<SmartListPage />} />
                <Route path="calendar" element={<CalendarPage />} />
                <Route path="habits" element={<HabitsPage />} />
                <Route path="settings" element={<WorkspaceSettingsPage />} />
                <Route path="t/:ident" element={<TicketRedirect />} />
                <Route path="b/:prefix" element={<BoardLayout />}>
                  <Route index element={<TicketsPage />} />
                  <Route path="tickets" element={<Navigate to=".." replace />} />
                  <Route path="t/:ident" element={<TicketPage />} />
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

/** Stable short ticket links resolve to their board context. */
function TicketRedirect() {
  const { ident = "" } = useParams();
  return <Navigate to={`/b/${ident.split("-")[0]}/t/${ident}`} replace />;
}
