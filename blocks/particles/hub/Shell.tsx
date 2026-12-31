import { Building2, House, LogOut, Shield, UserRound } from "lucide-react";
import type { ReactNode } from "react";
import { Avatar, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger, Page, RibbonButton, RibbonShell, Stack, Text } from "../../src";
import { open } from "../particle";
import { Toasts } from "../parts/toasts";
import { account, enabledPlugins, meOf, type Me } from "./mock";
import { appIcons } from "./show";
import { serverPages, type SettingsTab } from "./Settings";

/** A smaller icon with a thinner stroke, for entries that lead somewhere rather than act: lighter than the ones beside them. */
function Light({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden className="flex size-4 shrink-0 items-center justify-center [&_svg]:size-3.5! [&_svg]:stroke-[1.25]!">
      {children}
    </span>
  );
}

export const root = "/hub";
const inRoot = (path: string) => `${root}${path}`;

/** Where a page is, taken from its path: a workspace's (`/hub/w/<id>/…`) or the hub's own. */
export function placeOf(path: string) {
  const workspace = path.match(/^\/hub\/w\/([^/]+)(\/.*)?$/);
  if (workspace) return { workspace: workspace[1]!, page: (workspace[2] ?? "").replace(/\/+$/, "") };
  return { workspace: undefined, page: path.replace(/^\/hub/, "").replace(/\/+$/, "") };
}

/** The workspace of a page, or `null` when the page is not under one. */
export function workspaceOf(path: string): { me: Me; page: string } | null {
  const { workspace, page } = placeOf(path);
  if (!workspace) return null;
  return { me: meOf[workspace] ?? meOf["w-personal"]!, page };
}

/**
 * Everything around the pages of the hub: the ribbon with the icons of all apps, and the page beside it. There is no
 * menu of the hub's own: the rest is in the menu of the user icon, which opens the Settings dialog (in `View`).
 * Both are Blocks shells; the hub adds nothing of its own. Apps that are open in the hub are not part of this particle.
 */
export function Shell({ path, workspace, openSettings, children }: {
  path: string;
  /** The open workspace, if any; its cards follow it when another one is chosen in the menu. */
  workspace?: { id: string; name: string };
  /** Opens the Settings dialog on a page: state, not the address. */
  openSettings: (tab: SettingsTab) => void;
  children: ReactNode;
}) {
  const { user, workspaces } = account;
  const here = workspace?.id ?? account.workspaces.find((w) => w.is_default)!.id;
  const inApp = placeOf(path).page.startsWith("/dispatch");
  const ribbon = enabledPlugins().map((a) => ({
    id: a.id,
    label: a.label,
    icon: appIcons[a.id],
    href: `#${inRoot(`/w/${here}`)}`,
    active: a.id === "dispatch" && inApp,
    onOpen: () => open(a.id === "dispatch" ? inRoot(`/w/${here}/dispatch`) : inRoot(`/w/${here}`)),
  }));
  // The same page in the other workspace: the Home stays where it is and shows the other one; an app that is open opens there.
  const switchTo = (w: string) => open(inRoot(path.replace(/^\/hub\/w\/[^/]+/, "").startsWith("/dispatch") ? `/w/${w}/dispatch` : ""));
  return (
    <Toasts>
      <RibbonShell
        label="Apps"
        items={[{ id: "home", label: "Home", icon: <House />, href: `#${root}`, active: !inApp, onOpen: () => open(root) }, ...ribbon]}
        end={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <RibbonButton label={`${user.name} · workspaces and settings`}>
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
              <DropdownMenuItem onSelect={() => openSettings({ kind: "workspace", page: "settings" })}>
                <Light>
                  <Building2 />
                </Light>
                Workspace settings
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => openSettings({ kind: "account" })}>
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
                      <DropdownMenuItem key={p.page} onSelect={() => openSettings({ kind: "server", page: p.page })}>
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
        <Page>{children}</Page>
      </RibbonShell>
    </Toasts>
  );
}


