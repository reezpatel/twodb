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
import { ConnectionPage } from "./tworouter/ConnectionPage.tsx";
import { ConnectionsPage } from "./tworouter/ConnectionsPage.tsx";
import { TryPage } from "./tworouter/TryPage.tsx";
import { UsagePage } from "./tworouter/UsagePage.tsx";
import { AdminOnly, Shell, Workspace } from "./parts/Shell.tsx";

export function App() {
  return (
    <Routes>
      <Route path="/sign-in" element={<SignInPage />} />
      <Route element={<Shell />}>
        <Route index element={<Navigate to="/workspaces" replace />} />
        <Route path="workspaces" element={<WorkspacesPage />} />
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
          <Route path="tworouter">
            <Route index element={<ConnectionsPage />} />
            <Route path="connections/:connection" element={<ConnectionPage />} />
            <Route path="usage" element={<UsagePage />} />
            <Route path="try" element={<TryPage />} />
          </Route>
        </Route>
        <Route path="account" element={<AccountPage />} />
        <Route path="admin" element={<AdminOnly />}>
          <Route index element={<Navigate to="users" replace />} />
          <Route path="users" element={<AdminUsers />} />
          <Route path="workspaces" element={<AdminWorkspaces />} />
          <Route path="plugins" element={<AdminPlugins />} />
          <Route path="log" element={<AdminLog />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
