import { Boxes, Building2, KeyRound, Plug, ScrollText, Settings, User, Users } from "lucide-react";
import type { ReactNode } from "react";
import { Avatar, Dialog, DialogContent, SidebarHeader, SidebarItemList, Stack, useLargeViewport, type SidebarItem } from "../../src";
import { account, workspaces } from "./mock";
import { open } from "../particle";

/** What the Workspaces dialog shows: one workspace, and one of its pages. */
export interface WorkspaceTab {
  /** The workspace, or none when the user is in none. */
  id?: string;
  /** A page of it, looked at without entering the workspace. */
  page?: string;
}
/** What the Settings dialog shows: the account, or a page of the server. */
export type SettingsTab = { kind: "account" } | { kind: "server"; page: "users" | "workspaces" | "plugins" | "log" };

/** The pages of a workspace that can be looked at without entering it. */
export const workspacePages = [
  { path: "/spaces", label: "Spaces", icon: <Boxes /> },
  { path: "/members", label: "Members", icon: <Users /> },
  { path: "/keys", label: "API keys", icon: <KeyRound /> },
  { path: "/settings", label: "Workspace settings", icon: <Settings /> },
];

export const workspacesPath = (tab: WorkspaceTab) => {
  const q = new URLSearchParams();
  if (tab.id) q.set("of", tab.id);
  if (tab.page) q.set("page", tab.page.replace(/^\//, ""));
  return `/hub/workspaces${q.size ? `?${q}` : ""}`;
};
export const settingsPath = (tab: SettingsTab) => (tab.kind === "account" ? "/hub/settings" : `/hub/settings?tab=server&page=${tab.page}`);

/** What the address of the Workspaces dialog says: the workspace in its address, else the one that is open, else the first one. */
export function workspaceTabOf(query: URLSearchParams, current?: string): WorkspaceTab {
  const of = query.get("of");
  const id = (of && workspaces().some((w) => w.id === of) ? of : undefined) ?? (current && workspaces().some((w) => w.id === current) ? current : undefined) ?? workspaces()[0]?.id;
  const page = query.get("page");
  // Without a page in the address, the workspace's own settings are shown.
  return { id, page: page && workspacePages.some((p) => p.path === `/${page}`) ? `/${page}` : "/settings" };
}

/** What the address of the Settings dialog says. Unknown or forbidden tabs fall back to the account. */
export function settingsTabOf(query: URLSearchParams): SettingsTab {
  const page = query.get("page");
  if (query.get("tab") === "server" && account.user.super_admin && (page === "users" || page === "workspaces" || page === "plugins" || page === "log")) return { kind: "server", page };
  return { kind: "account" };
}

const server: SidebarItem[] = [
  { id: "server/users", label: "Users", icon: <Users /> },
  { id: "server/workspaces", label: "Workspaces", icon: <Building2 /> },
  { id: "server/plugins", label: "Plugins", icon: <Plug /> },
  { id: "server/log", label: "Log", icon: <ScrollText /> },
];

/** A large dialog with the sidenav at the left and the page at the right. On a phone the sidenav is above the page. */
export function AppDialog({ label, title, logo, nav, children }: { label: string; title: string; logo: ReactNode; nav: ReactNode; children: ReactNode }) {
  const large = useLargeViewport();
  return (
    <Dialog open onOpenChange={(next) => { if (!next) open("/hub"); }}>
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
              <span className="typ-caption truncate">{account.user.name}</span>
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

/**
 * One workspace at a time: the one that is open, with its pages at the left. To see another, the user switches workspace first.
 */
export function WorkspacesDialog({ tab, children }: { tab: WorkspaceTab; children: ReactNode }) {
  const w = workspaces().find((x) => x.id === tab.id);
  // Without a workspace there are no pages to show.
  const items: SidebarItem[] = w ? workspacePages.map((p) => ({ id: p.path, label: p.label, icon: p.icon, active: (tab.page ?? "") === p.path })) : [];
  return (
    <AppDialog
      label={w ? w.name : "Workspaces"}
      title={w?.name ?? "Workspaces"}
      logo={w ? <Avatar name={w.name} shape="square" size="sm" /> : <Building2 />}
      nav={<SidebarItemList items={items} onSelect={(item) => open(workspacesPath({ id: w?.id, page: item.id || undefined }))} />}
    >
      {children}
    </AppDialog>
  );
}

/** The account, and the server for super admins. */
export function SettingsDialog({ tab, children }: { tab: SettingsTab; children: ReactNode }) {
  const items: SidebarItem[] = [
    { id: "account", label: "Account", icon: <User />, active: tab.kind === "account" },
    ...(account.user.super_admin ? server.map((s) => ({ ...s, active: tab.kind === "server" && `server/${tab.page}` === s.id })) : []),
  ];
  return (
    <AppDialog label="Settings" title="Settings" logo={<Settings />} nav={<SidebarItemList items={items} onSelect={(item) => open(settingsPath(item.id === "account" ? { kind: "account" } : { kind: "server", page: item.id.replace(/^server\//, "") as "users" | "workspaces" | "plugins" | "log" }))} />}>
      {children}
    </AppDialog>
  );
}

