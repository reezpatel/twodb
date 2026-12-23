import { useQueryClient } from "@tanstack/react-query";
import {
  Alert, AppShell, AppShellBody, AppShellContent, AppShellHeader, AppShellMain, Avatar, Button, CenteredPage, DropdownMenu, DropdownMenuContent,
  DropdownMenuItem, DropdownMenuTrigger, IconButton, Page, Select, Sidebar, Stack, Text,
  useLargeViewport,
} from "@twodb/blocks";
import { Boxes, Building2, ChartColumn, KeyRound, LogOut, Menu, MessageSquare, Plug, Route as RouteIcon, ScrollText, Settings, User, Users } from "lucide-react";
import { useState } from "react";
import { Navigate, Outlet, useLocation, useNavigate, useParams } from "react-router";
import { auth, codeOf, messageOf } from "../api/client.ts";
import { ConfirmItIsYou } from "./ConfirmItIsYou.tsx";
import { useAccount, useQuickAction, useRead } from "./data.ts";
import { Loaded } from "./Loaded.tsx";

const inWorkspace = [
  { id: "spaces", label: "Spaces", icon: <Boxes /> },
  { id: "members", label: "Members", icon: <Users /> },
  { id: "keys", label: "API keys", icon: <KeyRound /> },
  { id: "settings", label: "Settings", icon: <Settings /> },
];
/** The screens of plugins, by the id of the plugin. */
const ofPlugins = [
  {
    id: "tworouter",
    label: "TwoRouter",
    items: [
      { id: "tworouter", label: "Connections", icon: <RouteIcon /> },
      { id: "tworouter/usage", label: "Usage", icon: <ChartColumn /> },
      { id: "tworouter/try", label: "Use it", icon: <MessageSquare /> },
    ],
  },
];
const forAdmins = [
  { id: "/admin/users", label: "Users", icon: <Users /> },
  { id: "/admin/workspaces", label: "Workspaces", icon: <Building2 /> },
  { id: "/admin/plugins", label: "Plugins", icon: <Plug /> },
  { id: "/admin/log", label: "Log", icon: <ScrollText /> },
];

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
    client.clear();
    navigate("/sign-in?new");
  });

  const all = account.data?.workspaces ?? [];
  // On other pages the menu shows the one that opens first.
  const here = pathname.match(/^\/w\/([^/]+)/)?.[1] ?? all.find((w) => w.is_default)?.id ?? all[0]?.id;
  const plugins = useRead("kernel.plugins", {}, here, all.some((w) => w.id === here));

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
    navigate(to);
  };
  const own = (items: typeof inWorkspace) => items.map((i) => ({ ...i, id: `/w/${here}/${i.id}` }));
  const on = here ? ofPlugins.filter((s) => plugins.data?.some((p) => p.id === s.id && p.enabled)) : [];
  const sections = [...(here ? [{ id: "workspace", label: "Workspace", items: own(inWorkspace) }] : []), ...on.map((s) => ({ ...s, items: own(s.items) }))];
  if (user.super_admin) sections.push({ id: "server", label: "Server", items: forAdmins });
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
              onValueChange={(w) => go(`/w/${w}/spaces`)}
              options={workspaces.map((w) => ({ value: w.id, label: w.name }))}
              searchable={workspaces.length > 8}
            />
          }
          items={[{ id: "/workspaces", label: "Your workspaces", icon: <Building2 /> }]}
          sections={sections}
          activeId={pathname.replace(/\/connections\/.*/, "")}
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
            <Stack grow>{large ? null : "TwoDB"}</Stack>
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
      <ConfirmItIsYou user={user.id} />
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
