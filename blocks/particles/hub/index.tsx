import { useEffect, useState } from "react";
import { open, type Particle } from "../particle";
import { Toasts } from "../parts/toasts";
import { AccountPage, NoWorkspace } from "./Server";
import { AdminLog, AdminPlugins, AdminUsers, AdminWorkspaces } from "./Admin";
import { HomePage, KeysPage, MembersPage, SettingsPage, SpacesPage } from "./Workspace";
import { JobPage, MachinesPage, jobById } from "./Dispatch";
import { SignIn } from "./SignIn";
import { Shell, root, workspaceOf } from "./Shell";
import { SettingsDialog, settingsTabOf, type SettingsTab } from "./Settings";
import { Dialogs } from "./Dialogs";
import { NotFound } from "./show";
import { account, meOf } from "./mock";

export { root };

const w = (id: string, rest = "") => `/w/${id}${rest}`;

function View({ path }: { path: string }) {
  const [page = root, search = ""] = path.split("?");
  const query = new URLSearchParams(search);
  const state = query.get("state") ?? undefined;
  const chosen = query.get("of") ?? undefined;
  const dialog = query.get("dialog") ?? undefined;
  const about = query.get("about") ?? undefined;
  const inPage = page.slice(root.length);
  const go = (next: string) => open(next.startsWith("/") ? next : `${root}${next}`);
  const setQuery = (change: Record<string, string | null>) => {
    const q = new URLSearchParams(query);
    for (const [k, v] of Object.entries(change)) (v === null ? q.delete(k) : q.set(k, v));
    open(`${page}${q.size ? `?${q}` : ""}`);
  };
  const openDialog = (next: string | null, of?: string) => setQuery({ dialog: next, about: of ?? null });
  const close = () => openDialog(null);

  // Sign-in is a page of its own, without the ribbon or the menu.
  if (inPage === "/sign-in") return <Toasts><SignIn state={state} /></Toasts>;

  const place = workspaceOf(page);
  // The open workspace: the one under the address, else the one chosen in the menu (`of`), else the one that opens first. `state=empty`: a user without one.
  const me = state === "empty" ? undefined : place?.me ?? meOf[chosen && account.workspaces.some((x) => x.id === chosen) ? chosen : account.workspaces.find((x) => x.is_default)!.id]!;
  // Which page of the Settings dialog is open is state here, as it is in the ribbon of the hub: not the address. A screen of
  // the docs may name it in the query once; closing the dialog shows what was under it, and the address does not change.
  // An old address of a page (`/hub/w/<id>/spaces`, `/hub/settings`) opens the dialog on it too, once: the hub has no page of its own but the Home and Machines.
  const oldQuery =
    inPage.startsWith("/workspaces") ? new URLSearchParams({ page: query.get("page") ?? "settings" })
    : inPage === "/settings" || inPage === "/account" ? new URLSearchParams({ page: query.get("page") ?? "account", tab: query.get("tab") ?? "" })
    : inPage.startsWith("/admin/") ? new URLSearchParams({ page: inPage.slice("/admin/".length), tab: "server" })
    : place && place.page !== "" && !place.page.startsWith("/dispatch") ? new URLSearchParams({ page: place.page.slice(1) })
    : null;
  const asked = query.get("page") ? settingsTabOf(query) : oldQuery ? settingsTabOf(oldQuery) : null;
  const old = oldQuery !== null;
  const [tab, setTab] = useState<SettingsTab | null>(asked);
  // Only when the address changes, as the docs open another screen; the menu of the user icon does it by state alone.
  useEffect(() => {
    setTab(asked);
  }, [search, inPage]);
  const openSettings = (next: SettingsTab) => setTab(next);
  // A page that cannot be shown now, such as a workspace's without one, is the account.
  const shown: SettingsTab | null = tab ? (tab.kind !== "workspace" || me ? tab : { kind: "account" }) : null;

  const inner =
    !me ? <NoWorkspace openDialog={(d) => openDialog(d)} />
    : !place || place.page === "" || old ? <HomePage me={me} />
    : place.page === "/dispatch" || place.page === "/dispatch/" ? <MachinesPage state={state} go={go} openDialog={(d) => openDialog(d)} />
    : place.page.startsWith("/dispatch/jobs/") ? (() => { const job = jobById(place.page.slice("/dispatch/jobs/".length)); return job ? <JobPage job={job} state={state} openDialog={(d) => openDialog(d)} /> : <NotFound what="job" back={`${root}${w(me.workspace, "/dispatch")}`} label="Machines" />; })()
    : <NotFound what="page" back={`${root}${w(me.workspace)}`} label="Home" />;
  const settingsPage = shown && me
    ? shown.kind === "account" ? <AccountPage state={state} openDialog={(d) => openDialog(d)} />
    : shown.kind === "server" ? shown.page === "users" ? <AdminUsers state={state} openDialog={openDialog} />
      : shown.page === "workspaces" ? <AdminWorkspaces openDialog={openDialog} />
      : shown.page === "plugins" ? <AdminPlugins state={state} openDialog={openDialog} />
      : <AdminLog />
    : shown.page === "spaces" ? <SpacesPage me={me} state={state} openDialog={(d) => openDialog(d)} />
    : shown.page === "members" ? <MembersPage me={me} state={state} openDialog={(d) => openDialog(d)} />
    : shown.page === "keys" ? <KeysPage me={me} state={state} openDialog={(d) => openDialog(d)} />
    : <SettingsPage me={me} openDialog={(d) => openDialog(d)} />
    : shown ? <AccountPage state={state} openDialog={(d) => openDialog(d)} /> : null;

  return (
    <Shell path={page} workspace={me ? { id: me.workspace, name: me.workspace_name } : undefined} openSettings={openSettings}>
      {/* The dialog is over the Home, which stays under it. */}
      <div key={page} className="contents">{inner}</div>
      {shown ? <SettingsDialog tab={shown} workspace={me ? { id: me.workspace, name: me.workspace_name } : undefined} onPage={setTab} onClose={() => setTab(null)}>{settingsPage}</SettingsDialog> : null}
      <Dialogs dialog={dialog} me={me?.workspace} about={about} close={close} />
    </Shell>
  );
}

const group = (name: string, screens: [path: string, label: string][]) => screens.map(([path, label]) => ({ path: `${root}${path}`, label, group: name }));

export const hub: Particle = {
  id: "hub",
  name: "Hub",
  View,
  screens: [
    ...group("Sign in", [
      ["/sign-in", "With a passkey"],
      ["/sign-in?state=error", "A way did not work"],
      ["/sign-in?state=recovery", "Lost your passkey"],
      ["/sign-in?state=invite", "Invited to a workspace"],
      ["/sign-in?state=for-app", "For an app"],
      ["/sign-in?state=app", "Which workspaces an app gets"],
      ["/sign-in?state=done", "Done"],
      ["/sign-in?state=setup", "Set up a new server"],
    ]),
    // The hub is one page: the Home, with the cards of the apps of the open workspace. The rest is in the menu of the user icon.
    ...group("Home", [
      ["", "Home · the open workspace"],
      ["?of=w-unpatch", "Home · a workspace with many apps"],
      ["?of=w-northwind", "Home · a workspace you are a member of"],
      ["?state=empty", "No workspace yet"],
    ]),
    // The Settings dialog is state, not an address: its page is named in the query only so that a screen can open it.
    ...group("Settings · the workspace", [
      ["?page=settings", "Workspace settings"],
      ["?page=settings&dialog=new-workspace", "New workspace"],
      ["?page=settings&dialog=rename-workspace", "Rename workspace"],
      ["?page=settings&dialog=delete-workspace", "Delete workspace"],
      ["?page=spaces", "Spaces"],
      ["?page=spaces&dialog=new-space", "New space"],
      ["?page=spaces&dialog=delete-space&about=s-archive", "Delete a space that loses entries"],
      ["?of=w-personal&page=spaces&state=empty", "No spaces yet"],
      ["?page=members", "Members"],
      ["?page=members&dialog=invite", "Invite somebody"],
      ["?page=members&dialog=add", "Add a member"],
      ["?page=members&dialog=make-owner", "Make owner"],
      ["?page=members&dialog=remove-member", "Remove a member"],
      ["?of=w-northwind&page=members", "Members as a member"],
      ["?of=w-northwind&page=members&dialog=leave", "Leave"],
      ["?of=w-personal&page=keys", "API keys"],
      ["?of=w-personal&page=keys&dialog=new-key", "New key"],
      ["?of=w-personal&page=keys&dialog=revoke-key", "Revoke a key"],
      ["?of=w-northwind&page=keys&state=empty", "No keys yet"],
    ]),
    ...group("Machines", [
      [w("w-personal", "/dispatch"), "Machines and jobs"],
      [w("w-personal", "/dispatch?dialog=run"), "Run a command"],
      [w("w-personal", "/dispatch?state=empty"), "No machines yet"],
      [w("w-personal", "/dispatch/jobs/j-running"), "A job that runs"],
      [w("w-personal", "/dispatch/jobs/j-failed"), "A job that failed"],
      [w("w-personal", "/dispatch/jobs/j-done"), "A job that is done"],
      [w("w-personal", "/dispatch/jobs/j-waiting"), "Waiting for an offline machine"],
      [w("w-personal", "/dispatch/jobs/j-running?state=lost"), "Connection lost"],
      [w("w-personal", "/dispatch/jobs/j-running?dialog=stop-job"), "Stop a job"],
      [w("w-personal", "/dispatch/jobs/gone"), "Job does not exist"],
    ]),
    ...group("Settings · account", [
      ["?page=account", "Account"],
      ["?page=account&dialog=rename", "Rename"],
      ["?page=account&dialog=codes", "New recovery codes"],
      ["?page=account&dialog=pair", "Enter a code"],
      ["?page=account&dialog=remove-login", "Remove a way to sign in"],
      ["?page=account&dialog=sign-out-device", "Sign out a device"],
      ["?page=account&dialog=sign-out-everywhere", "Sign out everywhere"],
      ["?page=account&state=problem", "A provider did not work"],
    ]),
    ...group("Settings · server", [
      ["?tab=server&page=users", "Users"],
      ["?tab=server&page=users&dialog=make-admin&about=u-mira", "Make a super admin"],
      ["?tab=server&page=users&dialog=disable-user&about=u-old", "Disable a user"],
      ["?tab=server&page=workspaces", "Workspaces"],
      ["?tab=server&page=workspaces&dialog=limit&about=w-northwind", "Limit for files"],
      ["?tab=server&page=workspaces&dialog=failed-jobs&about=w-unpatch", "Failed jobs"],
      ["?tab=server&page=workspaces&dialog=replace-owner&about=w-tom", "Replace the owner"],
      ["?tab=server&page=workspaces&dialog=delete-admin-workspace&about=w-tom", "Delete a workspace"],
      ["?tab=server&page=plugins", "Plugins"],
      ["?tab=server&page=plugins&dialog=switch-off&about=engage", "Switch a plugin off"],
      ["?tab=server&page=log", "Log"],
    ]),
    // Old addresses: the same page in the dialog.
    ...group("Old addresses", [
      ["/workspaces", "Workspaces → the dialog"],
      ["/settings", "Settings → the dialog"],
      ["/admin/users", "Admin → the dialog"],
      [w("w-personal", "/spaces"), "/w/<id>/spaces → the dialog"],
    ]),
  ],
};
