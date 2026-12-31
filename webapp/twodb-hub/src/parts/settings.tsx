import { Dialog, DialogContent, SidebarHeader, SidebarSection, Stack, Text, useLargeViewport } from "@twodb/blocks";
import { Avatar } from "@twodb/blocks";
import { Boxes, Building2, KeyRound, Plug, ScrollText, Settings, User, Users } from "lucide-react";
import { createContext, useContext, type ReactNode } from "react";
import { AdminLog } from "../pages/AdminLog.tsx";
import { AdminPlugins } from "../pages/AdminPlugins.tsx";
import { AdminUsers } from "../pages/AdminUsers.tsx";
import { AdminWorkspaces } from "../pages/AdminWorkspaces.tsx";
import { AccountPage } from "../pages/AccountPage.tsx";
import { KeysPage } from "../pages/KeysPage.tsx";
import { MembersPage } from "../pages/MembersPage.tsx";
import { SettingsPage } from "../pages/SettingsPage.tsx";
import { SpacesPage } from "../pages/SpacesPage.tsx";
import { AccountContext, useAccount, useRead } from "./data.ts";
import { Loaded } from "./Loaded.tsx";

/**
 * Which dialog is open, and on what page. `null`: none. There are two:
 * - **Workspace**: the open workspace with its pages (Spaces, Members, API keys, its settings).
 * - **Settings**: the account, and for super admins the server's pages.
 * The address does not change with either.
 */
export type DialogTab =
  | { kind: "workspace"; page: "spaces" | "members" | "keys" | "settings" }
  | { kind: "account" }
  | { kind: "server"; page: ServerPage };

type ServerPage = "users" | "workspaces" | "plugins" | "log";

/** What an old address says to show: the last part of it, or `undefined` for the Home. `server`: it names a page of the server. */
export function dialogTabOf(page: string | undefined, server = false): DialogTab | undefined {
  if (server) return serverPages.find((p) => p.page === page) ? { kind: "server", page: page as ServerPage } : undefined;
  if (page === "spaces" || page === "members" || page === "keys" || page === "settings") return { kind: "workspace", page };
  if (page === "account") return { kind: "account" };
  return undefined;
}

/** The pages of the server, for super admins. */
export const serverPages = [
  { page: "users", label: "Users", icon: <Users /> },
  { page: "workspaces", label: "Workspaces", icon: <Building2 /> },
  { page: "plugins", label: "Plugins", icon: <Plug /> },
  { page: "log", label: "Log", icon: <ScrollText /> },
] as const;

/** The name of the dialog a page is in. */
export const dialogOf = (tab: DialogTab): "Workspace" | "Settings" => (tab.kind === "workspace" ? "Workspace" : "Settings");

/** The label of a page, for the title of the window. */
export function labelOf(tab: DialogTab): string {
  if (tab.kind === "account") return "Account";
  if (tab.kind === "server") return serverPages.find((p) => p.page === tab.page)!.label;
  return tab.page === "settings" ? "Workspace settings" : tab.page === "keys" ? "API keys" : tab.page[0]!.toUpperCase() + tab.page.slice(1);
}

/** Which page of which dialog is open, and opening or closing it. `null`: closed. The address does not change. */
export const DialogContext = createContext<{ tab: DialogTab | null; open: (tab: DialogTab | null) => void }>({ tab: null, open: () => {} });
export const useDialog = () => useContext(DialogContext);

/** A large dialog with a sidenav at the left and a page at the right. On a phone the sidenav is above the page. */
export function AppDialog({ label, title, logo, nav, children }: { label: string; title: string; logo: ReactNode; nav: ReactNode; children: ReactNode }) {
  const large = useLargeViewport();
  const { open } = useDialog();
  const { user } = useAccount();
  return (
    <Dialog open onOpenChange={(next) => { if (!next) open(null); }}>
      <DialogContent size="app" aria-describedby={undefined}>
        {/* The dialog content is a flex box; this row must take all of its width, or it shrinks to what the sidenav needs. */}
        <Stack direction={large ? "row" : "col"} fill grow className="w-full">
          <Stack direction="col" gap="sm" className={large ? "w-60 shrink-0 border-r border-outline bg-card p-3" : "shrink-0 border-b border-outline bg-card p-3"}>
            <SidebarHeader title={title} logo={logo} />
            <nav aria-label={label} className={large ? "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto" : "flex max-h-40 flex-row flex-wrap gap-1 overflow-y-auto"}>
              {nav}
            </nav>
            <Stack direction="row" gap="sm" align="center" className={large ? "border-t border-outline pt-3" : "hidden"}>
              <User />
              <Text variant="caption" truncate>
                {user.name}
              </Text>
            </Stack>
          </Stack>
          {/* `fill` gives the height; `grow` takes the rest of the width, and `min-w-0` lets it shrink below its content. */}
          <Stack direction="col" fill grow scroll="y" padding="lg">
            {children}
          </Stack>
        </Stack>
      </DialogContent>
    </Dialog>
  );
}

/** The page of a dialog. The workspace's pages need the open workspace, which the dialogs provide in the context; the others do not. */
function Page({ tab }: { tab: DialogTab }) {
  if (tab.kind === "account") return <AccountPage />;
  if (tab.kind === "server") return tab.page === "users" ? <AdminUsers /> : tab.page === "workspaces" ? <AdminWorkspaces /> : tab.page === "plugins" ? <AdminPlugins /> : <AdminLog />;
  return tab.page === "spaces" ? <SpacesPage /> : tab.page === "members" ? <MembersPage /> : tab.page === "keys" ? <KeysPage /> : <SettingsPage />;
}

/** Either dialog, on a page. The page decides which: the workspace's are in the Workspace dialog, the rest in Settings. */
export function HubDialog({ tab }: { tab: DialogTab }) {
  return tab.kind === "workspace" ? <WorkspaceDialog page={tab.page} /> : <SettingsDialog tab={tab} />;
}

/** The open workspace with its pages at the left. To see another, the user switches workspace first, in the menu of the user icon. */
export function WorkspaceDialog({ page }: { page: "spaces" | "members" | "keys" | "settings" }) {
  const account = useAccount();
  const { here } = useContext(AccountContext)!;
  const workspace = account.workspaces.find((w) => w.id === here);
  const { open } = useDialog();
  // The workspace's pages need the open workspace, also beside an app, where nothing else has loaded it.
  const me = useRead("kernel.me", {}, here, !!here);
  const items = [
    { id: "spaces", label: "Spaces", icon: <Boxes />, active: page === "spaces" },
    { id: "members", label: "Members", icon: <Users />, active: page === "members" },
    { id: "keys", label: "API keys", icon: <KeyRound />, active: page === "keys" },
    { id: "settings", label: "Workspace settings", icon: <Settings />, active: page === "settings" },
  ];
  return (
    <AppDialog label={workspace?.name ?? "Workspace"} title={workspace?.name ?? "Workspace"} logo={workspace ? <Avatar name={workspace.name} shape="square" size="sm" /> : <Building2 />} nav={<SidebarSection id="workspace" items={items} onSelectItem={(item) => open({ kind: "workspace", page: item.id as typeof page })} />}>
      <AccountContext.Provider value={{ account, here, me: me.data }}>
        {me.data ? <Page tab={{ kind: "workspace", page }} /> : here ? <Loaded of={me}>{() => null}</Loaded> : null}
      </AccountContext.Provider>
    </AppDialog>
  );
}

/** The account, and the server for super admins, in groups. */
export function SettingsDialog({ tab }: { tab: Exclude<DialogTab, { kind: "workspace" }> }) {
  const account = useAccount();
  const { open } = useDialog();
  const at = tab.kind === "account" ? "account" : `server/${tab.page}`;
  const sections = [
    { id: "you", label: "You", items: [{ id: "account", label: "Account", icon: <User />, active: at === "account" }] },
    ...(account.user.super_admin
      ? [{ id: "server", label: "Server", items: serverPages.map((s) => ({ id: `server/${s.page}`, label: s.label, icon: s.icon, active: at === `server/${s.page}` })) }]
      : []),
  ];
  const go = (id: string) => open(id === "account" ? { kind: "account" } : ({ kind: "server", page: id.slice("server/".length) } as DialogTab));
  return (
    <AppDialog label="Settings" title="Settings" logo={<Settings />} nav={sections.map((section) => <SidebarSection key={section.id} {...section} onSelectItem={(item) => go(item.id)} />)}>
      <Page tab={tab} />
    </AppDialog>
  );
}

