import { Navigate, useLocation, useParams } from "react-router";
import { useAccount, useHereId } from "./data.ts";
import { KeysPage } from "../pages/KeysPage.tsx";
import { MembersPage } from "../pages/MembersPage.tsx";
import { SettingsPage } from "../pages/SettingsPage.tsx";
import { SpacesPage } from "../pages/SpacesPage.tsx";
import { settingsTabOf, workspaceTabOf, type SettingsTab, type WorkspaceTab } from "./settings.tsx";

/**
 * Which of the two large dialogs is open, from the address: `/workspaces/<workspace>/<page>` or `/settings/<page>`.
 * `null` when no dialog is open. The pages under them are the hub's own, so each also opens alone.
 */
export function useDialog(): { kind: "workspaces"; tab: WorkspaceTab } | { kind: "settings"; tab: SettingsTab } | null {
  const account = useAccount();
  const here = useHereId(account);
  const { pathname } = useLocation();
  const workspace = pathname.match(/^\/workspaces(?:\/([^/]+))?(?:\/([^/]+))?$/);
  if (workspace) return { kind: "workspaces", tab: workspaceTabOf(!workspace[1] || workspace[1] === "_" ? here : workspace[1], workspace[2] ?? "settings") };
  const settings = pathname.match(/^\/settings(?:\/([^/]+))?$/);
  if (settings) return { kind: "settings", tab: settingsTabOf(settings[1], account.user.super_admin) };
  return null;
}

/** The address of a page in a dialog, for when a page is opened under `/w/<workspace>/…` and should be the dialog's. */
/** The page of a workspace that the address names, for the Workspaces dialog. `/w/<workspace>/<page>` has these too. */
export function WorkspacePage() {
  const { page } = useParams();
  if (page === "spaces") return <SpacesPage />;
  if (page === "members") return <MembersPage />;
  if (page === "keys") return <KeysPage />;
  return <SettingsPage />;
}

/** The first page after signing in: the open workspace's settings, or the list when there is none. */
export function First() {
  const here = useHereId(useAccount());
  return <Navigate to={here ? `/workspaces/${here}/settings` : "/workspaces"} replace />;
}

