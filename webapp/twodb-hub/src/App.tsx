import { Navigate, Route, Routes, useParams } from "react-router";
import { JobPage } from "./dispatch/JobPage.tsx";
import { JobsPage } from "./dispatch/JobsPage.tsx";
import { SignInPage } from "./pages/SignInPage.tsx";
import { Frame } from "./parts/Frame.tsx";
import { EngageConnected } from "./parts/EngageConnected.tsx";
import { PluginPage } from "./parts/PluginPage.tsx";
import { Shell, Workspace } from "./parts/Shell.tsx";
import { dialogTabOf } from "./parts/settings.tsx";

export function App() {
  return (
    <Routes>
      <Route path="/sign-in" element={<SignInPage />} />
      <Route element={<Shell />}>
        {/* Under a workspace: an app inside the hub (its own routes follow), or one of the hub's old pages, which is the Home with the Settings dialog open. */}
        <Route path="engage/connected" element={<EngageConnected />} />
        <Route path="w/:workspace/:plugin/*" element={<InWorkspace />} />
        <Route path="w/:workspace" element={<Navigate to="/" replace />} />
        {/* Dispatch is a page of the hub, under the workspace. Ranked above the rest by its fixed segment. */}
        <Route path="w/:workspace/dispatch/*" element={<Workspace />}>
          <Route index element={<JobsPage />} />
          <Route path="jobs/:job" element={<JobPage />} />
        </Route>
        {/* The hub itself is one page; its Settings dialog is not an address. */}
        <Route index element={<Frame />} />
        {/* Old addresses of the hub's own pages: the Home, with that page of the Settings dialog open once. */}
        <Route path="workspaces" element={<Navigate to="/" replace />} />
        <Route path="workspaces/:workspace" element={<Navigate to="/" replace />} />
        <Route path="workspaces/:workspace/:page" element={<OldAddress />} />
        <Route path="settings" element={<Navigate to="/" replace />} />
        <Route path="settings/:page" element={<OldAddress />} />
        <Route path="settings/server/:page" element={<OldAddress server />} />
        <Route path="account" element={<Navigate to="/" state={{ page: { kind: "account" } }} replace />} />
        <Route path="admin/:page" element={<OldAddress server />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

/** The first word after `/w/<id>/` names an app, or one of the hub's old pages: that is the Home with the Settings dialog open. */
function InWorkspace() {
  const { plugin } = useParams();
  const tab = dialogTabOf(plugin);
  if (tab) return <Navigate to="/" state={{ page: tab }} replace />;
  return <PluginPage />;
}

/** `/workspaces/<id>/<page>`, `/settings/<page>` and, with `server`, `/settings/server/<page>` and `/admin/<page>`: the Home, with that page of the dialog open. An unknown one is only the Home. */
function OldAddress({ server }: { server?: boolean }) {
  const { page } = useParams();
  const tab = dialogTabOf(page, server);
  return <Navigate to="/" state={tab ? { page: tab } : undefined} replace />;
}

