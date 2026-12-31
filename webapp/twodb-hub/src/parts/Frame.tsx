import { Boxes, Building2, KeyRound, Server, Settings, Users } from "lucide-react";
import { useEffect } from "react";
import { Outlet, useLocation, useNavigate } from "react-router";
import { SidebarShell } from "@twodb/blocks";
import { useDialog } from "./DialogFrame.tsx";
import { useAccount, useHereId } from "./data.ts";
import { wayTo } from "./places.tsx";
import { SettingsDialog, WorkspacesDialog, workspacePages } from "./settings.tsx";

/** The pages of a workspace, in its menu. `Settings` is the big dialog. */
const inWorkspace = [
  { path: "", label: "Home", icon: <Building2 /> },
  { path: "/spaces", label: "Spaces", icon: <Boxes /> },
  { path: "/members", label: "Members", icon: <Users /> },
  { path: "/keys", label: "API keys", icon: <KeyRound /> },
  { path: "/dispatch", label: "Machines", icon: <Server /> },
];

/** Around the pages of the hub itself, with their menu. Plugins bring their own. */
export function Frame() {
  const account = useAccount();
  const here = useHereId(account);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  // While one of the two dialogs is open, the way says where it is inside it.
  const dialog = useDialog();
  const way = wayOf(dialog, pathname, account.workspaces.map((w) => ({ id: w.id, name: w.name })));
  const title = [...way.map((w) => w.label).reverse(), "TwoDB"].join(" · ");
  useEffect(() => void (document.title = title), [title]);

  // The dialog shows one of the workspace's pages over it, so that page's item is the active one.
  const shown = dialog?.kind === "workspaces" && dialog.tab.id ? `/w/${dialog.tab.id}${dialog.tab.page === "settings" ? "/settings" : `/${dialog.tab.page}`}` : dialog?.kind === "settings" ? null : pathname.replace(/\/+$/, "").replace(/\/jobs\/[^/]+$/, "");
  const atSettings = pathname.startsWith("/settings/") || pathname.startsWith("/admin/");
  const items = [
    ...(here
      ? inWorkspace.map((p) => ({ id: `/w/${here}${p.path}`, label: p.label, icon: p.icon, active: shown === `/w/${here}${p.path}` }))
      : [{ id: "/workspaces", label: "Your workspaces", icon: <Building2 />, active: pathname.startsWith("/workspaces") }]),
    { id: "/settings/account", label: "Settings", icon: <Settings />, active: atSettings && !dialog },
  ];
  const page = <Outlet context={{ account }} />;
  return (
    <SidebarShell sidebar={{ title: "TwoDB", resizable: false, defaultWidth: 232, items, onSelect: (i) => void navigate(i.id) }} way={way.map((w) => ({ ...w, onOpen: w.href ? () => void navigate(w.href!) : undefined }))}>
      {/* A dialog shows the page that is under it; nothing else is seen meanwhile. */}
      {dialog?.kind === "workspaces" && dialog.tab.id ? <WorkspacesDialog tab={dialog.tab}><Outlet context={{ account }} /></WorkspacesDialog> : null}
      {dialog?.kind === "settings" ? <SettingsDialog tab={dialog.tab}><Outlet context={{ account }} /></SettingsDialog> : null}
      {dialog ? null : page}
    </SidebarShell>
  );
}

/** The way to a page, for the top of the screen. The dialogs are in it too. */
function wayOf(dialog: ReturnType<typeof useDialog>, pathname: string, workspaces: { id: string; name: string }[]) {
  if (dialog?.kind === "workspaces" && dialog.tab.id) {
    const name = workspaces.find((w) => w.id === dialog.tab.id)?.name ?? "Workspaces";
    return [{ label: name }, { label: workspacePages.find((p) => p.path === dialog.tab.page)?.label ?? "Settings" }];
  }
  if (dialog?.kind === "settings") {
    const { tab } = dialog;
    return [{ label: "Settings" }, { label: tab.kind === "account" ? "Account" : tab.page[0]!.toUpperCase() + tab.page.slice(1) }];
  }
  return wayTo(pathname, workspaces);
}

