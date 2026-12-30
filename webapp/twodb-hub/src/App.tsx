import { Navigate, Route, Routes } from "react-router";
import { AccountPage } from "./pages/AccountPage.tsx";
import { AdminLog } from "./pages/AdminLog.tsx";
import { AdminPlugins } from "./pages/AdminPlugins.tsx";
import { AdminUsers } from "./pages/AdminUsers.tsx";
import { AdminWorkspaces } from "./pages/AdminWorkspaces.tsx";
import { JobPage } from "./dispatch/JobPage.tsx";
import { JobsPage } from "./dispatch/JobsPage.tsx";
import { HomePage } from "./pages/HomePage.tsx";
import { KeysPage } from "./pages/KeysPage.tsx";
import { MembersPage } from "./pages/MembersPage.tsx";
import { SettingsPage } from "./pages/SettingsPage.tsx";
import { SignInPage } from "./pages/SignInPage.tsx";
import { SpacesPage } from "./pages/SpacesPage.tsx";
import { WorkspacesPage } from "./pages/WorkspacesPage.tsx";
import { Frame } from "./parts/Frame.tsx";
import { PluginPage } from "./parts/PluginPage.tsx";
import { AdminOnly, Shell, Workspace } from "./parts/Shell.tsx";
import { First, WorkspacePage } from "./parts/DialogFrame.tsx";

export function App() {
  return (
    <Routes>
      <Route path="/sign-in" element={<SignInPage />} />
      <Route element={<Shell />}>
        <Route path="w/:workspace/:plugin/*" element={<PluginPage />} />
        <Route element={<Frame />}>
          <Route index element={<First />} />
          {/* Without a workspace: the list, and making the first one. */}
          <Route path="workspaces" element={<WorkspacesPage />} />
          {/* The two large dialogs (`Frame` draws them over these pages). Their pages are those of the hub. */}
          <Route path="workspaces/:workspace/:page" element={<Workspace />}>
            <Route index element={<WorkspacePage />} />
          </Route>
          <Route path="settings">
            <Route index element={<Navigate to="account" replace />} />
            <Route path="account" element={<AccountPage />} />
            {/* The server, for super admins only; `AdminOnly` sends the others to the account. */}
            <Route element={<AdminOnly to="/settings/account" />}>
              <Route path="users" element={<AdminUsers />} />
              <Route path="workspaces" element={<AdminWorkspaces />} />
              <Route path="plugins" element={<AdminPlugins />} />
              <Route path="log" element={<AdminLog />} />
            </Route>
          </Route>
          <Route path="w/:workspace" element={<Workspace />}>
            <Route index element={<HomePage />} />
            <Route path="spaces" element={<SpacesPage />} />
            <Route path="members" element={<MembersPage />} />
            <Route path="keys" element={<KeysPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="dispatch">
              <Route index element={<JobsPage />} />
              <Route path="jobs/:job" element={<JobPage />} />
            </Route>
          </Route>
          <Route path="account" element={<Navigate to="/settings/account" replace />} />
          {/* Old addresses of the server pages. */}
          <Route path="admin" element={<Navigate to="/settings/users" replace />} />
          <Route path="admin/:page" element={<AdminOnly />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Route>
    </Routes>
  );
}
