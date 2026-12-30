import { Boxes, Building2, House, KeyRound, LogOut, Plug, ScrollText, Server, Settings, Shield, UserRound, Users, Workflow } from "lucide-react";
import type { ReactNode } from "react";
import type { SidebarItem } from "../../src";
import { Avatar, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger, Page, RibbonButton, RibbonShell, SidebarShell, Stack, Text, type BreadcrumbItem } from "../../src";
import { open } from "../particle";
import { Toasts } from "../parts/toasts";
import { account, enabledPlugins, meOf, type Me } from "./mock";
import { appIcons } from "./show";
import { settingsPath, workspacesPath } from "./Settings";

/** A smaller icon with a thinner stroke, for entries that lead somewhere rather than act: lighter than the ones beside them. */
function Light({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden className="flex size-4 shrink-0 items-center justify-center [&_svg]:size-3.5! [&_svg]:stroke-[1.25]!">
      {children}
    </span>
  );
}

/** The pages of the server, for super admins. */
const serverPages = [
  { page: "users", label: "Users", icon: <Users /> },
  { page: "workspaces", label: "Workspaces", icon: <Building2 /> },
  { page: "plugins", label: "Plugins", icon: <Plug /> },
  { page: "log", label: "Log", icon: <ScrollText /> },
] as const;

export const root = "/hub";
const inRoot = (path: string) => `${root}${path}`;
/** Pages of the hub that belong to a workspace. */
const inWorkspace = [
  { path: "", label: "Home", icon: <House /> },
  { path: "/spaces", label: "Spaces", icon: <Boxes /> },
  { path: "/members", label: "Members", icon: <Users /> },
  { path: "/keys", label: "API keys", icon: <KeyRound /> },
  { path: "/dispatch", label: "Machines", icon: <Server /> },
  { path: "/settings", label: "Workspace settings", icon: <Settings /> },
];

/** Where a page is in the hub, taken from its path. */
export function placeOf(path: string) {
  const workspace = path.match(/^\/hub\/w\/([^/]+)(\/.*)?$/);
  if (workspace) return { workspace: workspace[1]!, page: (workspace[2] ?? "").replace(/\/+$/, "") };
  return { workspace: undefined, page: path.replace(/\/+$/, "") };
}

/** The way to a page, for the top of the screen. The page itself comes last. */
export function wayOf(path: string): BreadcrumbItem[] {
  const { workspace, page } = placeOf(path);
  if (workspace) {
    const me = meOf[workspace];
    const way: BreadcrumbItem[] = [{ label: me?.workspace_name ?? "Workspace", href: "#/hub/w/" + workspace }];
    const place = inWorkspace.find((p) => p.path === page);
    if (place) way.push({ label: place.label });
    const job = path.match(/\/dispatch\/jobs\/([^/]+)$/);
    if (job) way.push({ label: "Machines", href: "#/hub/w/" + workspace + "/dispatch" }, { label: "Job" });
    return way;
  }
  return [{ label: path.startsWith(inRoot("/workspaces")) || path === root ? "Workspaces" : "Settings" }];
}

/** The page under the address, or the first one. */
export function workspaceOf(path: string): { me: Me; page: string } | null {
  const { workspace, page } = placeOf(path);
  if (!workspace) return null;
  return { me: meOf[workspace] ?? meOf["w-personal"]!, page };
}

interface ShellProps {
  path: string;
  /** Of the server, or of a workspace. */
  in: "server" | "workspace";
  /** The way to this page, when the address alone does not say it (the big dialog). */
  way?: BreadcrumbItem[];
  children: ReactNode;
}

/**
 * Everything around the pages of the hub: the ribbon with the icons of all apps, and the menu of the hub beside it.
 * Both are Blocks shells; the hub adds nothing of its own. Apps that are open in the hub are not part of this particle.
 */
export function Shell({ path, in: where, way, children }: ShellProps) {
  const { user, workspaces } = account;
  const here = where === "workspace" ? placeOf(path).workspace ?? account.workspaces.find((w) => w.is_default)!.id : account.workspaces.find((w) => w.is_default)!.id;
  const plugins = enabledPlugins();
  // The ribbon: Home, then every app. None is "open", as apps have their own particles.
  const ribbon = [
    { id: "home", label: "Your workspaces", icon: <House />, href: `#${workspacesPath({ id: where === "workspace" ? here : undefined })}`, onOpen: () => open(workspacesPath({ id: where === "workspace" ? here : undefined })) },
    ...plugins.map((p) => ({ id: p.id, label: p.label, icon: appIcons[p.id] ?? <Workflow />, href: "#/hub/workspaces", onOpen: () => open("/hub/workspaces") })),
  ];
  const switchTo = (w: string) => open(inRoot(where === "workspace" ? `/w/${w}${placeOf(path).page}` : `/w/${w}`));
  // The menu of the hub: where one starts, and everything about oneself, one's workspaces and the server. Both are the Settings dialog.
  const atWorkspaces = path.startsWith(inRoot("/workspaces")) || path === root || path === `${root}/`;
  const items: SidebarItem[] = [
    // Opens on the workspace that is open, if any. Highlighted by `active`, as its address carries that workspace.
    { id: workspacesPath({ id: where === "workspace" ? here : undefined }), label: "Your workspaces", icon: <Building2 />, active: atWorkspaces },
    { id: inRoot("/settings"), label: "Settings", icon: <Settings />, active: path.startsWith(inRoot("/settings")) || path === inRoot("/account") || path.startsWith(inRoot("/admin")) },
  ];
  return (
    <Toasts>
      <RibbonShell
        label="Apps"
        items={ribbon}
        end={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <RibbonButton label={`${user.name} · workspaces and account`}>
                <Avatar name={user.name} size="sm" />
              </RibbonButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" side="right" className="w-60">
              <DropdownMenuLabel>
                <Stack direction="row" gap="sm" align="center">
                  <Avatar name={user.name} size="sm" />
                  <Stack className="min-w-0">
                    <Text truncate>{user.name}</Text>
                    <Text variant="caption" truncate>
                      {user.email}
                    </Text>
                  </Stack>
                </Stack>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={here} onValueChange={switchTo}>
                {workspaces.map((w) => (
                  <DropdownMenuRadioItem key={w.id} value={w.id}>
                    <Avatar name={w.name} shape="square" size="xs" />
                    {w.name}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
              <DropdownMenuItem onSelect={() => open(workspacesPath({ id: here }))}>
                <Building2 /> Your workspaces
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => open(settingsPath({ kind: "account" }))}>
                <Light>
                  <UserRound />
                </Light>
                Personal settings
              </DropdownMenuItem>
              {user.super_admin ? (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <Light>
                      <Shield />
                    </Light>
                    Server settings
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    {serverPages.map((p) => (
                      <DropdownMenuItem key={p.page} onSelect={() => open(settingsPath({ kind: "server", page: p.page }))}>
                        {p.icon}
                        {p.label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              ) : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => open(inRoot("/sign-in"))}>
                <LogOut /> Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      >
        <SidebarShell
          sidebar={{
            title: "TwoDB",
            logo: <Avatar name="TwoDB" shape="square" size="sm" />,
            resizable: false,
            defaultWidth: 232,
            items,
            onSelect: (item) => open(item.id),
          }}
          way={way ?? wayOf(path)}
        >
          <Page as="div" width="narrow">
            {children}
          </Page>
        </SidebarShell>
      </RibbonShell>
    </Toasts>
  );
}

/** The frame for a page that is not in a workspace: workspaces, account, the server. */
export function ServerShell({ path, children }: { path: string; children: ReactNode }) {
  return (
    <Shell path={path} in="server">
      {children}
    </Shell>
  );
}

