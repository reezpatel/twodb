import { BarChart3, Braces, CloudUpload, GitBranch, Globe2, History, LayoutDashboard, LayoutGrid, Plus, Settings } from "lucide-react";
import type { ReactNode } from "react";
import { Badge, Button, Page, SidebarShell } from "../../src";
import { open } from "../particle";
import { Toasts } from "../parts/toasts";
import { sites } from "./mock";

const root = "/publish";
const siteRoot = `${root}/sites/acme`;
const sections = [
  { path: "", label: "Overview", icon: <LayoutDashboard /> },
  { path: "/deploy", label: "Deploy", icon: <CloudUpload /> },
  { path: "/releases", label: "Releases", icon: <History /> },
  { path: "/channels", label: "Previews", icon: <GitBranch /> },
  { path: "/config", label: "Configuration", icon: <Braces /> },
  { path: "/domains", label: "Domains", icon: <Globe2 /> },
  { path: "/usage", label: "Usage", icon: <BarChart3 /> },
  { path: "/settings", label: "Settings", icon: <Settings /> },
];

/** Publish owns this menu and its breadcrumbs. The hub ribbon and workspace picker sit outside. */
export function Shell({ page, children }: { page: string; children: ReactNode }) {
  const inSite = page.startsWith(`${root}/sites/`);
  const site = sites.find((s) => page.startsWith(`${root}/sites/${s.id}`));
  const suffix = site ? page.slice(`${root}/sites/${site.id}`.length) : "";
  const section = sections.find((item) => item.path === suffix) ?? sections[0]!;
  const active = inSite ? `${root}/sites/acme${section.path}` : root;
  const items = inSite ? sections.map((item) => ({ id: `${siteRoot}${item.path}`, label: item.label, icon: item.icon })) : [];
  const way = [{ label: "Publish", href: `#${root}` }, ...(inSite ? [{ label: site?.name ?? "Unknown site", href: site ? `#${root}/sites/${site.id}` : undefined }, ...(section.path || page.includes("/releases/") ? [{ label: section.path ? section.label : "Releases", href: `#${siteRoot}/releases` }] : []), ...(page.includes("/releases/") ? [{ label: `Release #${page.split("/").at(-1)}` }] : [])] : [{ label: "Websites" }])];
  const create = () => open(`${page}${page.includes("?") ? "&" : "?"}dialog=new`);
  const deploy = () => open(`${siteRoot}/deploy`);
  return <Toasts><SidebarShell
    defaultOpen={inSite}
    sidebar={{
      title: "Publish", logo: <Globe2 />, resizable: false, defaultWidth: 224,
      sections: inSite ? [{ id: "site", label: "Website", items }, { id: "all", items: [{ id: root, label: "All websites", icon: <LayoutGrid /> }] }] : [{ id: "sites", label: "Hosting", items: [{ id: root, label: "Websites", icon: <LayoutGrid /> }] }],
      activeId: active, onSelect: (item) => open(item.id),
      footer: <div className="grid gap-2 border-t border-outline p-3"><span className="typ-caption">Static hosting, without the busywork.</span><Badge size="sm" tone="success">All systems normal</Badge></div>,
    }}
    way={way}
    actions={inSite ? <Button size="sm" onClick={deploy}><CloudUpload /> Deploy</Button> : <Button size="sm" onClick={create}><Plus /> New site</Button>}
  ><Page as="div" width="wide">{children}</Page></SidebarShell></Toasts>;
}
