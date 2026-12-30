import { useQueryClient } from "@tanstack/react-query";
import {
  Alert, Avatar, Button, CenteredPage, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator,
  DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger, Page, RibbonButton, RibbonShell, Stack, Text,
} from "@twodb/blocks";
import { ConfirmItIsYou } from "@twodb/session";
import { Building2, House, LogOut, Shield, UserRound } from "lucide-react";
import type { ReactNode } from "react";
import { Navigate, Outlet, useLocation, useNavigate, useParams } from "react-router";
import { auth, codeOf, messageOf } from "../api/client.ts";
import type { AccountInfo, MeInfo } from "../api/kernel.ts";
import { useAccount, useHereId, useQuickAction, useRead } from "./data.ts";
import { Loaded } from "./Loaded.tsx";
import { endNotifications } from "./notifications.ts";
import { appsOf, isSite, placeIn, placeOf } from "./places.tsx";
import { serverPages, settingsPath, workspacesPath } from "./settings.tsx";

/** A smaller icon with a thinner stroke, for entries that lead somewhere rather than act: lighter than the ones beside them. */
function Light({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden className="flex size-4 shrink-0 items-center justify-center [&_svg]:size-3.5! [&_svg]:stroke-[1.25]!">
      {children}
    </span>
  );
}

/** Around everything of somebody who is signed in: the ribbon with all apps, and the open one or a page of the hub beside it. */
export function Shell() {
  const account = useRead("kernel.account", {});
  if (account.data) return <Ribbon account={account.data} />;
  if (!account.error || codeOf(account.error) === "session.ended") return null; // on the way to the sign-in page
  return (
    <CenteredPage title="TwoDB">
      <Alert tone="danger" action={{ label: "Try again", onClick: () => void account.refetch() }}>
        {messageOf(account.error)}
      </Alert>
    </CenteredPage>
  );
}

function Ribbon({ account }: { account: AccountInfo }) {
  const { user, workspaces } = account;
  const here = useHereId(account);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const plugins = useRead("kernel.plugins", {}, here, !!here);
  const leave = useQuickAction(async () => {
    await auth("leave", {});
    await endNotifications();
    client.clear();
    navigate("/sign-in?new");
  });
  const apps = here
    ? appsOf(plugins.data).map((a) => {
        const href = placeIn(here, a.pages[0]!);
        const active = !a.pages[0]!.site && `${pathname}/`.startsWith(`${href}/`);
        // Another website of the server is loaded by the browser.
        return { id: a.id, label: a.label, icon: a.icon, href, active, onOpen: isSite(href) ? undefined : () => void navigate(href) };
      })
    : [];
  // The ribbon's first icon: the hub, on the workspace that is open.
  const homePage = "/workspaces";
  // The same page in the other workspace. What is below it, such as one connection, is only in this one.
  const switchTo = (w: string) => {
    const app = apps.find((a) => a.active);
    if (app) navigate(`/w/${w}/${app.id}`);
    else if (pathname.startsWith("/w/")) navigate(placeOf(pathname).replace(/^\/w\/[^/]+/, `/w/${w}`));
    else navigate(workspacesPath({ id: w, page: "settings" }));
  };
  return (
    <>
      <RibbonShell
        label="Apps"
        items={[{ id: "home", label: "Your workspaces", icon: <House />, href: homePage, active: !apps.some((a) => a.active), onOpen: () => void navigate(homePage) }, ...apps]}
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
              <DropdownMenuItem onSelect={() => void navigate(workspacesPath({ id: here, page: "settings" }))}>
                <Building2 /> Your workspaces
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void navigate(settingsPath({ kind: "account" }))}>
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
                      <DropdownMenuItem key={p.page} onSelect={() => void navigate(settingsPath({ kind: "server", page: p.page }))}>
                        {p.icon}
                        {p.label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              ) : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => leave.run(undefined)}>
                <LogOut /> Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      >
      {/* Otherwise the apps would be missing without a word. */}
        {plugins.error && !plugins.data ? (
          <Alert tone="danger" action={{ label: "Try again", onClick: () => void plugins.refetch() }}>
            The apps could not be loaded. {messageOf(plugins.error)}
          </Alert>
        ) : null}
        <Outlet context={{ account }} />
      </RibbonShell>
      <ConfirmItIsYou user={user.id} onAnotherWay={() => navigate("/sign-in?back=" + encodeURIComponent(pathname))} />
    </>
  );
}

/** Loads the workspace in the address. `alone`: there is no page around it. */
export function OpenWorkspace({ alone, children }: { alone?: boolean; children: (me: MeInfo) => ReactNode }) {
  const account = useAccount();
  const { workspace = "" } = useParams();
  const known = account.workspaces.some((w) => w.id === workspace);
  const me = useRead("kernel.me", {}, workspace, known);
  if (me.data) return children(me.data);
  const why = known ? (
    <Loaded of={me}>{() => null}</Loaded>
  ) : (
    <>
      <Text variant="heading">You have no access to this workspace.</Text>
      <Button asChild variant="link">
        <a href="/">Open another one</a>
      </Button>
    </>
  );
  return alone ? <Page width="narrow">{why}</Page> : why;
}
/** For the pages of the hub itself. */
export function Workspace() {
  const account = useAccount();
  // The key starts each page anew, so nothing typed goes to another workspace.
  return <OpenWorkspace>{(me) => <Outlet key={me.workspace} context={{ account, me }} />}</OpenWorkspace>;
}

/** The server checks it again; this only avoids pages full of errors. `to`: where the others go. */
export function AdminOnly({ to = "/" }: { to?: string }) {
  const account = useAccount();
  const { page } = useParams();
  const { pathname } = useLocation();
  // The old addresses `/admin/<page>` lead to the same page in Settings.
  if (pathname.startsWith("/admin/")) return <Navigate to={`/settings/${page ?? "users"}`} replace />;
  return account.user.super_admin ? <Outlet context={{ account }} /> : <Navigate to={to} replace />;
}
