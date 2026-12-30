import { Building2, Settings } from "lucide-react";
import { useEffect } from "react";
import { Outlet, useLocation, useNavigate } from "react-router";
import { SidebarShell } from "@twodb/blocks";
import { useDialog } from "./DialogFrame.tsx";
import { useAccount, useHereId } from "./data.ts";
import { wayTo } from "./places.tsx";
import { SettingsDialog, WorkspacesDialog, workspacePages } from "./settings.tsx";

/** Around the pages of the hub itself, with their menu. Plugins bring their own. The menu has two: Your workspaces and Settings. */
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

  const atWorkspaces = pathname === "/workspaces" || pathname.startsWith("/workspaces/");
  const atSettings = pathname.startsWith("/settings/") || pathname.startsWith("/admin/");
  const items = [
    { id: here ? `/workspaces/${here}/settings` : "/workspaces", label: "Your workspaces", icon: <Building2 />, active: atWorkspaces },
    { id: "/settings/account", label: "Settings", icon: <Settings />, active: atSettings },
  ];
  const page = <Outlet context={{ account }} />;
  return (
    <SidebarShell sidebar={{ title: "TwoDB", resizable: false, defaultWidth: 232, items, onSelect: (i) => void navigate(i.id) }} way={way.map((w) => ({ ...w, onOpen: w.href ? () => void navigate(w.href!) : undefined }))}>
      {/* A dialog shows the page that is under it; nothing else is seen meanwhile. */}
      {dialog?.kind === "workspaces" && dialog.tab.id ? <WorkspacesDialog tab={dialog.tab}><Outlet context={{ account }} /></WorkspacesDialog> : null}
      {dialog?.kind === "settings" ? <SettingsDialog tab={dialog.tab}><Outlet context={{ account }} /></SettingsDialog> : null}
      {page}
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


