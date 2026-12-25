import { useQueryClient } from "@tanstack/react-query";
import {
  Alert, AppShell, AppShellBody, AppShellContent, AppShellHeader, AppShellMain, Avatar, Breadcrumb, Button, CenteredPage, DropdownMenu, DropdownMenuContent,
  DropdownMenuItem, DropdownMenuTrigger, IconButton, Page, Select, Sidebar, Stack, Text,
  useLargeViewport,
} from "@twodb/blocks";
import { ConfirmItIsYou } from "@twodb/session";
import { Building2, LogOut, Menu, User } from "lucide-react";
import { useEffect, useState } from "react";
import { Navigate, Outlet, useLocation, useNavigate, useParams } from "react-router";
import { auth, codeOf, messageOf } from "../api/client.ts";
import { useAccount, useQuickAction, useRead } from "./data.ts";
import { Loaded } from "./Loaded.tsx";
import { endNotifications } from "./notifications.ts";
import { appsOf, forAdmins, home, inWorkspace, isSite, placeIn, placeOf, wayTo, type Place } from "./places.tsx";

/** The frame around all pages of somebody who is signed in. */
export function Shell() {
  const account = useRead("kernel.account", {});
  const [open, setOpen] = useState(false);
  const large = useLargeViewport();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const leave = useQuickAction(async () => {
    await auth("leave", {});
    await endNotifications();
    client.clear();
    navigate("/sign-in?new");
  });

  const all = account.data?.workspaces ?? [];
  // On other pages the menu shows the one that opens first.
  const here = pathname.match(/^\/w\/([^/]+)/)?.[1] ?? all.find((w) => w.is_default)?.id ?? all[0]?.id;
  const plugins = useRead("kernel.plugins", {}, here, all.some((w) => w.id === here));

  const way = wayTo(pathname, all);
  const title = [...way.map((w) => w.label).reverse(), "TwoDB"].join(" · ");
  useEffect(() => void (document.title = title), [title]);

  if (!account.data) {
    if (!account.error || codeOf(account.error) === "session.ended") return null; // on the way to the sign-in page
    return (
      <CenteredPage title="TwoDB">
        <Alert tone="danger" action={{ label: "Try again", onClick: () => void account.refetch() }}>
          {messageOf(account.error)}
        </Alert>
      </CenteredPage>
    );
  }
  const { user, workspaces } = account.data;
  const go = (to: string) => {
    setOpen(false);
    if (isSite(to)) location.assign(to);
    else navigate(to);
  };
  const items = (all: Place[], of?: string) => all.map((p) => ({ id: of ? placeIn(of, p) : p.path, label: p.label, icon: p.icon }));
  const sections: { id: string; label: string; items: ReturnType<typeof items>; error?: string }[] = [];
  if (here) {
    for (const a of appsOf(plugins.data)) sections.push({ id: a.id, label: a.label, items: items(a.pages, here) });
    // Otherwise they would be missing without a word.
    if (plugins.error && !plugins.data) sections.push({ id: "apps", label: "Apps", items: [], error: messageOf(plugins.error) });
    sections.push({ id: "workspace", label: "Workspace", items: items([home, ...inWorkspace], here) });
  }
  if (user.super_admin) sections.push({ id: "server", label: "Server", items: items(forAdmins) });
  // The same page in the other workspace.
  const switchTo = (w: string) => go(pathname.startsWith("/w/") ? placeOf(pathname).replace(/^\/w\/[^/]+/, `/w/${w}`) : `/w/${w}`);
  return (
    <AppShell>
      <AppShellBody>
        <Sidebar
          title="TwoDB"
          logo={<img src="/icon.svg" alt="" />}
          variant="responsive"
          open={open}
          onOpenChange={setOpen}
          resizable={false}
          toolbar={
            <Select
              aria-label="Workspace"
              value={here}
              onValueChange={switchTo}
              options={workspaces.map((w) => ({ value: w.id, label: w.name }))}
              searchable={workspaces.length > 8}
            />
          }
          items={[{ id: "/workspaces", label: "Your workspaces", icon: <Building2 /> }]}
          sections={sections}
          activeId={placeOf(pathname)}
          onSelect={(i) => (i.id === "sign-out" ? leave.run(undefined) : go(i.id))}
          footerItems={[
            { id: "/account", label: user.name, icon: <User /> },
            { id: "sign-out", label: "Sign out", icon: <LogOut /> },
          ]}
        />
        <AppShellMain>
          <AppShellHeader bordered size="lg">
            {large ? null : (
              <IconButton label="Menu" size="lg" onClick={() => setOpen(true)}>
                <Menu />
              </IconButton>
            )}
            <Stack grow>
              <Breadcrumb items={way.map((w) => ({ ...w, onOpen: w.href ? () => go(w.href!) : undefined }))} />
            </Stack>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="quiet" size="sm" aria-label="Your account">
                  <Avatar name={user.name} size="xs" /> {large ? user.name : null}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => go("/workspaces")}>
                  <Building2 /> Your workspaces
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => go("/account")}>
                  <User /> Account
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => leave.run(undefined)}>
                  <LogOut /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </AppShellHeader>
          <AppShellContent>
            <Page width="narrow">
              <Outlet context={{ account: account.data }} />
            </Page>
          </AppShellContent>
        </AppShellMain>
      </AppShellBody>
      <ConfirmItIsYou user={user.id} onAnotherWay={() => navigate("/sign-in?back=" + encodeURIComponent(pathname))} />
    </AppShell>
  );
}

/** Loads the workspace in the address. */
export function Workspace() {
  const account = useAccount();
  const { workspace = "" } = useParams();
  const known = account.workspaces.some((w) => w.id === workspace);
  const me = useRead("kernel.me", {}, workspace, known);
  if (!known)
    return (
      <>
        <Text variant="heading">You have no access to this workspace.</Text>
        <Button asChild variant="link">
          <a href="/">Open another one</a>
        </Button>
      </>
    );
  // The key starts each page anew, so nothing typed goes to another workspace.
  return <Loaded of={me}>{(me) => <Outlet key={workspace} context={{ account, me }} />}</Loaded>;
}

/** The server checks it again; this only avoids pages full of errors. */
export function AdminOnly() {
  const account = useAccount();
  return account.user.super_admin ? <Outlet context={{ account }} /> : <Navigate to="/" replace />;
}
