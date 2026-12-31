import { Dialog, DialogContent, SidebarHeader, SidebarSection, Stack, Text, useLargeViewport } from "@twodb/blocks";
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

/** A page of the Settings dialog. */
export type SettingsTab =
  | { kind: "workspace"; page: "spaces" | "members" | "keys" | "settings" }
  | { kind: "account" }
  | { kind: "server"; page: ServerPage };

type ServerPage = "users" | "workspaces" | "plugins" | "log";

/** What an old address says to show: the last part of it, or `undefined` for the Home. `server`: it names a page of the server. */
export function settingsTabOf(page: string | undefined, server = false): SettingsTab | undefined {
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

/** The label of a page, for the title of the window. */
export function labelOf(tab: SettingsTab): string {
  if (tab.kind === "account") return "Account";
  if (tab.kind === "server") return serverPages.find((p) => p.page === tab.page)!.label;
  return tab.page === "settings" ? "Workspace settings" : tab.page === "keys" ? "API keys" : tab.page[0]!.toUpperCase() + tab.page.slice(1);
}

/** Which page of the Settings dialog is open, and opening or closing it. `null`: closed. The address does not change. */
export const SettingsContext = createContext<{ tab: SettingsTab | null; open: (tab: SettingsTab | null) => void }>({ tab: null, open: () => {} });
export const useSettings = () => useContext(SettingsContext);

/** A large dialog with a sidenav at the left and a page at the right. On a phone the sidenav is above the page. */
export function AppDialog({ label, title, logo, nav, children }: { label: string; title: string; logo: ReactNode; nav: ReactNode; children: ReactNode }) {
  const large = useLargeViewport();
  const { open } = useSettings();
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
          <Stack direction="col" fill grow scroll="y" padding="lg">
            {children}
          </Stack>
        </Stack>
      </DialogContent>
    </Dialog>
  );
}

/** The page of the dialog. The workspace's pages need the open workspace, which `AppDialog` has in its context; the others do not. */
function Page({ tab }: { tab: SettingsTab }) {
  if (tab.kind === "account") return <AccountPage />;
  if (tab.kind === "server") return tab.page === "users" ? <AdminUsers /> : tab.page === "workspaces" ? <AdminWorkspaces /> : tab.page === "plugins" ? <AdminPlugins /> : <AdminLog />;
  return tab.page === "spaces" ? <SpacesPage /> : tab.page === "members" ? <MembersPage /> : tab.page === "keys" ? <KeysPage /> : <SettingsPage />;
}

const keyOf = (tab: SettingsTab) => (tab.kind === "account" ? "account" : `${tab.kind}/${tab.page}`);

/** The Settings dialog, over whatever is open: the pages of the open workspace, the account, and the server for super admins, in groups. */
export function SettingsDialog({ tab }: { tab: SettingsTab }) {
  const account = useAccount();
  const { here, me: known } = useContext(AccountContext)!;
  // The workspace's pages need the open workspace, also beside an app, where nothing else has loaded it.
  const me = useRead("kernel.me", {}, here, !!here);
  const openWorkspace = known ?? me.data;
  const { open } = useSettings();
  const at = keyOf(tab);
  const workspace = account.workspaces.find((w) => w.id === here);
  const sections = [
    ...(openWorkspace && workspace
      ? [{
          id: "workspace", label: workspace.name,
          items: [
            { id: "workspace/spaces", label: "Spaces", icon: <Boxes />, active: at === "workspace/spaces" },
            { id: "workspace/members", label: "Members", icon: <Users />, active: at === "workspace/members" },
            { id: "workspace/keys", label: "API keys", icon: <KeyRound />, active: at === "workspace/keys" },
            { id: "workspace/settings", label: "Workspace settings", icon: <Settings />, active: at === "workspace/settings" },
          ],
        }]
      : []),
    { id: "you", label: "You", items: [{ id: "account", label: "Account", icon: <User />, active: at === "account" }] },
    ...(account.user.super_admin
      ? [{ id: "server", label: "Server", items: serverPages.map((s) => ({ id: `server/${s.page}`, label: s.label, icon: s.icon, active: at === `server/${s.page}` })) }]
      : []),
  ];
  // A page that cannot be shown now, such as a workspace's after leaving it, is the account.
  const shown = sections.some((section) => section.items.some((item) => item.active)) ? tab : ({ kind: "account" } as SettingsTab);
  return (
    <AppDialog label="Settings" title="Settings" logo={<Settings />} nav={sections.map((section) => <SidebarSection key={section.id} {...section} onSelectItem={(item) => open(tabOf(item.id, account.user.super_admin))} />)}>
      <AccountContext.Provider value={{ account, here, me: openWorkspace }}>
        {here && !openWorkspace ? <Loaded of={me}>{() => null}</Loaded> : null}
        {openWorkspace || !here ? <Page tab={shown} /> : null}
      </AccountContext.Provider>
    </AppDialog>
  );
}

/** The tab of an item of the sidenav. The server's pages are for super admins; the others get the account. */
function tabOf(id: string, superAdmin: boolean): SettingsTab {
  if (id === "account") return { kind: "account" };
  const [kind, page] = id.split("/") as ["workspace" | "server", string];
  return kind === "server" && !superAdmin ? { kind: "account" } : ({ kind, page } as SettingsTab);
}
