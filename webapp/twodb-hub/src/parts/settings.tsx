import { Avatar, Dialog, DialogContent, SidebarHeader, SidebarItemList, Stack, Text, useLargeViewport, type SidebarItem } from "@twodb/blocks";
import { Boxes, Building2, KeyRound, Plug, ScrollText, Settings, User, Users } from "lucide-react";
import type { ReactNode } from "react";
import { useNavigate } from "react-router";
import { useAccount, useHereId } from "./data.ts";

/**
 * A large dialog with a sidenav at the left and a page at the right. On a phone the sidenav is above the page.
 * Closing it opens the page of `workspace`, where the apps are. Not "/": that opens the Workspaces dialog.
 */
export function AppDialog({ label, title, logo, nav, workspace, children }: { label: string; title: string; logo: ReactNode; nav: ReactNode; workspace?: string; children: ReactNode }) {
  const large = useLargeViewport();
  const navigate = useNavigate();
  const { user } = useAccount();
  return (
    <Dialog open onOpenChange={(next) => { if (!next) navigate(workspace ? `/w/${workspace}` : "/workspaces"); }}>
      <DialogContent size="app" aria-describedby={undefined}>
        {/* The dialog content is a flex box; this row must take all of its width, or it shrinks to what the sidenav needs. */}
        <Stack direction={large ? "row" : "col"} fill grow className="w-full">
          <Stack direction="col" gap="sm" className={large ? "w-60 shrink-0 border-r border-outline bg-card p-3" : "shrink-0 border-b border-outline bg-card p-3"}>
            <SidebarHeader title={title} logo={logo} />
            <nav aria-label={label} className={large ? "flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto" : "flex max-h-40 flex-row flex-wrap gap-1 overflow-y-auto"}>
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

/** The pages of a workspace that the Workspaces dialog shows. */
export const workspacePages = [
  { path: "spaces", label: "Spaces", icon: <Boxes /> },
  { path: "members", label: "Members", icon: <Users /> },
  { path: "keys", label: "API keys", icon: <KeyRound /> },
  { path: "settings", label: "Workspace settings", icon: <Settings /> },
] as const;
export type WorkspacePage = (typeof workspacePages)[number]["path"];

/** Where the Workspaces dialog is: the open workspace, and one of its pages. */
export interface WorkspaceTab {
  id?: string;
  page: WorkspacePage;
}

/** The address of the Workspaces dialog. Without a workspace it is the first page of the hub, which opens the one that is open. */
export const workspacesPath = (tab: WorkspaceTab) => (tab.id ? `/workspaces/${tab.id}/${tab.page}` : "/workspaces");

/** What the address of the Workspaces dialog says. Unknown pages fall back to its settings. */
export function workspaceTabOf(id: string | undefined, page: string | undefined): WorkspaceTab {
  const known = workspacePages.find((p) => p.path === page);
  return { id, page: known?.path ?? "settings" };
}

/** The pages of the server, for super admins. */
export const serverPages = [
  { page: "users", label: "Users", icon: <Users /> },
  { page: "workspaces", label: "Workspaces", icon: <Building2 /> },
  { page: "plugins", label: "Plugins", icon: <Plug /> },
  { page: "log", label: "Log", icon: <ScrollText /> },
] as const;
export type ServerPage = (typeof serverPages)[number]["page"];

/** Where the Settings dialog is: the account, or a page of the server. */
export type SettingsTab = { kind: "account" } | { kind: "server"; page: ServerPage };
export const settingsPath = (tab: SettingsTab) => (tab.kind === "account" ? "/settings/account" : `/settings/${tab.page}`);

/** What the address of the Settings dialog says. Unknown or forbidden pages fall back to the account. */
export function settingsTabOf(page: string | undefined, superAdmin: boolean): SettingsTab {
  const known = serverPages.find((p) => p.page === page);
  return known && superAdmin ? { kind: "server", page: known.page } : { kind: "account" };
}

/** The Workspaces dialog: one workspace at a time, the one that is open, with its pages at the left. Another one: switch workspace first. */
export function WorkspacesDialog({ tab, children }: { tab: WorkspaceTab; children: ReactNode }) {
  const account = useAccount();
  const navigate = useNavigate();
  const here = useHereId(account);
  const w = account.workspaces.find((x) => x.id === tab.id);
  // Without a workspace there are no pages to show.
  const items: SidebarItem[] = w ? workspacePages.map((p) => ({ id: p.path, label: p.label, icon: p.icon, active: tab.page === p.path })) : [];
  return (
    <AppDialog
      workspace={w?.id ?? here}
      label={w ? w.name : "Workspaces"}
      title={w?.name ?? "Workspaces"}
      logo={w ? <Avatar name={w.name} shape="square" size="sm" /> : <Building2 />}
      nav={<SidebarItemList items={items} onSelect={(item) => void navigate(workspacesPath({ id: w?.id, page: item.id as WorkspacePage }))} />}
    >
      {children}
    </AppDialog>
  );
}

/** The Settings dialog: the account, and the server for super admins. */
export function SettingsDialog({ tab, children }: { tab: SettingsTab; children: ReactNode }) {
  const navigate = useNavigate();
  const account = useAccount();
  const { user } = account;
  const here = useHereId(account);
  const items: SidebarItem[] = [
    { id: "account", label: "Account", icon: <User />, active: tab.kind === "account" },
    ...(user.super_admin ? serverPages.map((s) => ({ id: s.page, label: s.label, icon: s.icon, active: tab.kind === "server" && tab.page === s.page })) : []),
  ];
  return (
    <AppDialog
      workspace={here}
      label="Settings"
      title="Settings"
      logo={<Settings />}
      nav={<SidebarItemList items={items} onSelect={(item) => void navigate(item.id === "account" ? settingsPath({ kind: "account" }) : settingsPath({ kind: "server", page: item.id as ServerPage }))} />}
    >
      {children}
    </AppDialog>
  );
}

