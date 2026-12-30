import { open, type Particle } from "../particle";
import { Toasts } from "../parts/toasts";
import { AccountPage, NoWorkspace } from "./Server";
import { AdminLog, AdminPlugins, AdminUsers, AdminWorkspaces } from "./Admin";
import { HomePage, KeysPage, MembersPage, SettingsPage, SpacesPage } from "./Workspace";
import { JobPage, MachinesPage, jobById } from "./Dispatch";
import { SignIn } from "./SignIn";
import { Shell, root, workspaceOf } from "./Shell";
import { SettingsDialog, WorkspacesDialog, settingsTabOf, workspacePages, workspaceTabOf, type WorkspaceTab } from "./Settings";
import { Dialogs } from "./Dialogs";
import { NotFound } from "./show";
import { account, meOf, workspaceById } from "./mock";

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

  const admin = (d: string, of?: string) => setQuery({ dialog: d, about: of ?? null });

  // Workspaces: one large dialog for the workspace that is open, with its pages at the left. Another one: switch first.
  if (inPage === "/workspaces" || inPage === "" || inPage === "/") {
    // The workspace that is open: the one in the address, else the default one.
    const current = chosen && workspaceById(chosen) ? chosen : account.workspaces.find((x) => x.is_default)?.id;
    const tab: WorkspaceTab = state === "empty" ? {} : workspaceTabOf(query, current);
    const me = tab.id ? meOf[tab.id] : undefined;
    let inner;
    if (!me) inner = <NoWorkspace openDialog={(d) => admin(d)} />;
    else if (tab.page === "/spaces") inner = <SpacesPage me={me} state={state} openDialog={(d) => admin(d)} />;
    else if (tab.page === "/members") inner = <MembersPage me={me} state={state} openDialog={(d) => admin(d)} />;
    else if (tab.page === "/keys") inner = <KeysPage me={me} state={state} openDialog={(d) => admin(d)} />;
    else if (!tab.id) inner = <NoWorkspace openDialog={(d) => admin(d)} />;
    else inner = <SettingsPage me={me} openDialog={(d) => admin(d)} />;
    const way = [{ label: me?.workspace_name ?? "Workspaces" }, ...(me ? [{ label: workspacePages.find((x) => x.path === tab.page)?.label ?? "" }] : [])];
    return (
      <Shell path={page} in="server" way={way}>
        <div key={page} className="contents">{inner}</div>
        <WorkspacesDialog tab={tab}>{inner}</WorkspacesDialog>
        <Dialogs dialog={dialog} me={tab.id} about={about} close={close} />
      </Shell>
    );
  }

  // Settings: one large dialog with the account, and the server for super admins.
  if (inPage === "/settings" || inPage === "/account" || inPage.startsWith("/admin")) {
    const tab = settingsTabOf(query);
    const inner =
      tab.kind === "account" ? <AccountPage state={state} openDialog={(d) => admin(d)} />
      : tab.page === "users" ? <AdminUsers state={state} openDialog={admin} />
      : tab.page === "workspaces" ? <AdminWorkspaces openDialog={admin} />
      : tab.page === "plugins" ? <AdminPlugins state={state} openDialog={admin} />
      : <AdminLog />;
    const way = [{ label: "Settings" }, ...(tab.kind === "server" ? [{ label: "Server" }, { label: tab.page[0]!.toUpperCase() + tab.page.slice(1) }] : [{ label: "Account" }])];
    return (
      <Shell path={page} in="server" way={way}>
        <div key={page} className="contents">{inner}</div>
        <SettingsDialog tab={tab}>{inner}</SettingsDialog>
        <Dialogs dialog={dialog} me={account.workspaces.find((x) => x.is_default)!.id} about={about} close={close} />
      </Shell>
    );
  }

  const place = workspaceOf(page);
  const me = place?.me;
  let content;
  if (!me) content = <NotFound what="page" back={root} label="Your workspaces" />;
  else if (place.page === "") content = <HomePage me={me} />;
  else if (place.page === "/spaces") content = <SpacesPage me={me} state={state} openDialog={(d) => openDialog(d)} />;
  else if (place.page === "/members") content = <MembersPage me={me} state={state} openDialog={(d) => openDialog(d)} />;
  else if (place.page === "/keys") content = <KeysPage me={me} state={state} openDialog={(d) => openDialog(d)} />;
  else if (place.page === "/settings") content = <SettingsPage me={me} openDialog={(d) => openDialog(d)} />;
  else if (place.page === "/dispatch" || place.page === "/dispatch/") content = <MachinesPage state={state} go={go} openDialog={(d) => openDialog(d)} />;
  else if (place.page.startsWith("/dispatch/jobs/")) {
    const job = jobById(place.page.slice("/dispatch/jobs/".length));
    content = job ? <JobPage job={job} state={state} openDialog={(d) => openDialog(d)} /> : <NotFound what="job" back={`${root}${w(me.workspace, "/dispatch")}`} label="Machines" />;
  } else content = <NotFound what="page" back={`${root}${w(me.workspace)}`} label="Home" />;
  // Which workspace is open decides which dialog changes what.
  const dialogFor = me?.workspace ?? account.workspaces.find((x) => x.is_default)!.id;
  return (
    <Shell path={page} in={me ? "workspace" : "server"}>
      <div key={page} className="contents">
        {content}
      </div>
      <Dialogs dialog={dialog} me={dialogFor} about={about} close={close} />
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
    ...group("Workspaces", [
      ["/workspaces", "The open workspace (its settings)"],
      ["/workspaces?of=w-northwind", "A workspace you are a member of"],
      ["/workspaces?of=w-unpatch&page=spaces", "Spaces"],
      ["/workspaces?of=w-unpatch&page=spaces&dialog=new-space", "New space"],
      ["/workspaces?of=w-unpatch&page=spaces&dialog=delete-space&about=s-archive", "Delete a space that loses entries"],
      ["/workspaces?of=w-unpatch&page=members", "Members"],
      ["/workspaces?of=w-unpatch&page=members&dialog=invite", "Invite somebody"],
      ["/workspaces?of=w-unpatch&page=members&dialog=add", "Add a member"],
      ["/workspaces?of=w-unpatch&page=members&dialog=make-owner", "Make owner"],
      ["/workspaces?of=w-unpatch&page=members&dialog=remove-member", "Remove a member"],
      ["/workspaces?of=w-northwind&page=members&dialog=leave", "Leave"],
      ["/workspaces?of=w-personal&page=keys", "API keys"],
      ["/workspaces?of=w-personal&page=keys&dialog=new-key", "New key"],
      ["/workspaces?of=w-personal&page=keys&dialog=revoke-key", "Revoke a key"],
      ["/workspaces?of=w-unpatch&page=settings", "Workspace settings"],
      ["/workspaces?of=w-unpatch&page=settings&dialog=new-workspace", "New workspace"],
      ["/workspaces?of=w-unpatch&page=settings&dialog=rename-workspace", "Rename workspace"],
      ["/workspaces?of=w-unpatch&page=settings&dialog=delete-workspace", "Delete workspace"],
      ["/workspaces?state=empty", "No workspace yet"],
    ]),
    ...group("Inside a workspace", [
      [w("w-personal"), "Home · hatched cards of the apps"],
      [w("w-unpatch"), "Home · a workspace with many apps"],
      [w("w-personal", "/spaces"), "Spaces"],
      [w("w-unpatch", "/spaces?dialog=delete-space"), "Delete a space that loses entries"],
      [w("w-personal", "/spaces?state=empty"), "No spaces yet"],
      [w("w-northwind", "/spaces"), "Spaces as a member"],
      [w("w-unpatch", "/members"), "Members"],
      [w("w-northwind", "/members?dialog=leave"), "Leave"],
      [w("w-personal", "/keys"), "API keys"],
      [w("w-northwind", "/keys?state=empty"), "No keys yet"],
      [w("w-personal", "/settings"), "Workspace settings"],
      [w("w-northwind", "/settings"), "Workspace settings as a member"],
      [w("w-personal", "/nope"), "Page does not exist"],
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
      ["/settings", "Account"],
      ["/settings?dialog=rename", "Rename"],
      ["/settings?dialog=codes", "New recovery codes"],
      ["/settings?dialog=pair", "Enter a code"],
      ["/settings?dialog=remove-login", "Remove a way to sign in"],
      ["/settings?dialog=sign-out-device", "Sign out a device"],
      ["/settings?dialog=sign-out-everywhere", "Sign out everywhere"],
      ["/settings?state=problem", "A provider did not work"],
    ]),
    ...group("Settings · server", [
      ["/settings?tab=server&page=users", "Users"],
      ["/settings?tab=server&page=users&dialog=make-admin&about=u-mira", "Make a super admin"],
      ["/settings?tab=server&page=users&dialog=disable-user&about=u-old", "Disable a user"],
      ["/settings?tab=server&page=workspaces", "Workspaces"],
      ["/settings?tab=server&page=workspaces&dialog=limit&about=w-northwind", "Limit for files"],
      ["/settings?tab=server&page=workspaces&dialog=failed-jobs&about=w-unpatch", "Failed jobs"],
      ["/settings?tab=server&page=workspaces&dialog=replace-owner&about=w-tom", "Replace the owner"],
      ["/settings?tab=server&page=workspaces&dialog=delete-admin-workspace&about=w-tom", "Delete a workspace"],
      ["/settings?tab=server&page=plugins", "Plugins"],
      ["/settings?tab=server&page=plugins&dialog=switch-off&about=engage", "Switch a plugin off"],
      ["/settings?tab=server&page=log", "Log"],
    ]),
  ],
};

