import { Boxes, Building2, KeyRound, Plug, ScrollText, Settings, User, Users } from "lucide-react";
import type { ReactNode } from "react";
import { Dialog, DialogContent, SidebarHeader, SidebarSection, Stack, Text, useLargeViewport } from "../../src";
import { account } from "./mock";

/** A page of the Settings dialog: one of the open workspace's, the account, or one of the server's (super admins). */
export type SettingsTab =
  | { kind: "workspace"; page: "spaces" | "members" | "keys" | "settings" }
  | { kind: "account" }
  | { kind: "server"; page: "users" | "workspaces" | "plugins" | "log" };

/** The pages of the server, for super admins. */
export const serverPages = [
  { page: "users", label: "Users", icon: <Users /> },
  { page: "workspaces", label: "Workspaces", icon: <Building2 /> },
  { page: "plugins", label: "Plugins", icon: <Plug /> },
  { page: "log", label: "Log", icon: <ScrollText /> },
] as const;

export const labelOf = (tab: SettingsTab) =>
  tab.kind === "account" ? "Account" : tab.kind === "server" ? serverPages.find((p) => p.page === tab.page)!.label : tab.page === "settings" ? "Workspace settings" : tab.page === "keys" ? "API keys" : tab.page[0]!.toUpperCase() + tab.page.slice(1);

/** What the query says to show: `page` names a page; the server's need `tab=server`. Unknown or forbidden ones are the account. */
export function settingsTabOf(query: URLSearchParams): SettingsTab {
  const page = query.get("page");
  if (page === "spaces" || page === "members" || page === "keys" || page === "settings") return { kind: "workspace", page };
  if (query.get("tab") === "server" && account.user.super_admin && (page === "users" || page === "workspaces" || page === "plugins" || page === "log")) return { kind: "server", page };
  return { kind: "account" };
}

/**
 * The address of a screen of the docs: the Home, with the page of the dialog in its query so that it opens once. In the
 * hub the dialog is not an address at all; the docs need one per screen.
 */
export function settingsPath(tab: SettingsTab, of?: string) {
  const q = new URLSearchParams();
  if (of) q.set("of", of);
  if (tab.kind === "server") q.set("tab", "server");
  q.set("page", tab.kind === "account" ? "account" : tab.page);
  const s = q.toString();
  return `/hub${s ? `?${s}` : ""}`;
}

/** A large dialog with a sidenav at the left and a page at the right. On a phone the sidenav is above the page. Closing it is what was under it. */
export function AppDialog({ label, title, logo, nav, children, onClose }: { label: string; title: string; logo: ReactNode; nav: ReactNode; children: ReactNode; onClose: () => void }) {
  const large = useLargeViewport();
  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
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
                {account.user.name}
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

const keyOf = (tab: SettingsTab) => (tab.kind === "account" ? "account" : `${tab.kind}/${tab.page}`);

/** The Settings dialog, as the hub has it: the pages of the open workspace, the account, and the server for super admins, in groups. */
export function SettingsDialog({ tab, workspace, onPage, onClose, children }: {
  tab: SettingsTab;
  workspace?: { id: string; name: string };
  /** Another page of the dialog: state, not the address. */
  onPage: (tab: SettingsTab) => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const at = keyOf(tab);
  const go = (id: string) => onPage(tabOf(id));
  const sections = [
    ...(workspace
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
  return (
    <AppDialog label="Settings" title="Settings" logo={<Settings />} onClose={onClose} nav={sections.map((section) => <SidebarSection key={section.id} {...section} onSelectItem={(item) => go(item.id)} />)}>
      {children}
    </AppDialog>
  );
}

/** The tab of an item of the sidenav. The server's pages are for super admins; the others get the account. */
function tabOf(id: string): SettingsTab {
  if (id === "account") return { kind: "account" };
  const [kind, page] = id.split("/") as ["workspace" | "server", string];
  if (kind === "server" && !account.user.super_admin) return { kind: "account" };
  return { kind, page } as SettingsTab;
}

