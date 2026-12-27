import { Page, SidebarShell } from "@twodb/blocks";
import { Building2, User } from "lucide-react";
import { useEffect } from "react";
import { Outlet, useLocation, useNavigate } from "react-router";
import { useAccount, useHereId, useRead } from "./data.ts";
import { appsOf, forAdmins, home, inWorkspace, placeIn, placeOf, wayTo, type Place } from "./places.tsx";

/** Around the pages of the hub itself, with their menu. Plugins bring their own. */
export function Frame() {
  const account = useAccount();
  const here = useHereId(account);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const plugins = useRead("kernel.plugins", {}, here, !!here);
  const way = wayTo(pathname, account.workspaces);
  const title = [...way.map((w) => w.label).reverse(), "TwoDB"].join(" · ");
  useEffect(() => void (document.title = title), [title]);

  const items = (all: Place[], of?: string) => all.map((p) => ({ id: of ? placeIn(of, p) : p.path, label: p.label, icon: p.icon }));
  // Dispatch has no screens of its own yet.
  const own = appsOf(plugins.data).filter((a) => a.id === "dispatch").flatMap((a) => a.pages);
  const sections = [
    ...(here ? [{ id: "workspace", label: "Workspace", items: items([home, ...own, ...inWorkspace], here) }] : []),
    ...(account.user.super_admin ? [{ id: "server", label: "Server", items: items(forAdmins) }] : []),
  ];
  return (
    <SidebarShell
      sidebar={{
        title: "TwoDB",
        resizable: false,
        defaultWidth: 232,
        items: [
          { id: "/workspaces", label: "Your workspaces", icon: <Building2 /> },
          { id: "/account", label: "Account", icon: <User /> },
        ],
        sections,
        activeId: placeOf(pathname),
        onSelect: (i) => void navigate(i.id),
      }}
      way={way.map((w) => ({ ...w, onOpen: w.href ? () => void navigate(w.href!) : undefined }))}
    >
      <Page as="div" width="narrow">
        <Outlet context={{ account }} />
      </Page>
    </SidebarShell>
  );
}
