import { Bookmark, Bot, Boxes, Building2, CalendarDays, ChartColumn, CircleCheckBig, Contact, FileText, Folder, Globe2, House, KeyRound, LayoutDashboard, Mail, MessageSquare, MessagesSquare, PackageOpen, Plug, Repeat, Route as RouteIcon, ScrollText, Server, Settings, Sparkles, SquareKanban, Users, Workflow, Zap } from "lucide-react";
import type { ReactNode } from "react";
import type { WorkspaceId } from "../api/client.ts";
import type { PluginInfo } from "../api/kernel.ts";

/** A page in the menu. `path` follows the address of the workspace, or is a whole one for the server. */
export interface Place {
  path: string;
  /** Another website of the server; it is told the workspace. */
  site?: string;
  label: string;
  about: string;
  icon: ReactNode;
}
export const home: Place = { path: "", label: "Home", about: "", icon: <House /> };
export const inWorkspace: Place[] = [
  { path: "/spaces", label: "Spaces", about: "Sort what is in the workspace", icon: <Boxes /> },
  { path: "/members", label: "Members", about: "See, add and invite people", icon: <Users /> },
  { path: "/keys", label: "API keys", about: "Access for scripts", icon: <KeyRound /> },
  { path: "/settings", label: "Settings", about: "Name and more", icon: <Settings /> },
];
/** Plugins with screens, in the hub or on a website of their own. The first page of each opens it. */
export const apps: { id: string; label: string; about: string; icon: ReactNode; pages: Place[] }[] = [
  {
    id: "cord",
    label: "Cord",
    about: "Chats and calls with the members of the workspace",
    icon: <MessagesSquare />,
    pages: [{ path: "", site: "/cord", label: "Chats", about: "Messages, groups and calls", icon: <MessagesSquare /> }],
  },
  {
    id: "decode",
    label: "Decode",
    about: "Coding agents on your machines",
    icon: <Bot />,
    pages: [
      { path: "", site: "/decode", label: "Sessions", about: "Agents that work on your machines", icon: <Bot /> },
      { path: "", site: "/decode/settings", label: "Shared settings", about: "Instructions, prompts, skills and MCP servers for all agents", icon: <Settings /> },
    ],
  },
  {
    id: "dispatch",
    label: "Dispatch",
    about: "Commands and jobs on your machines",
    icon: <Server />,
    pages: [{ path: "/dispatch", label: "Machines", about: "Which are online, and what runs there", icon: <Server /> }],
  },
  {
    id: "engage",
    label: "Engage",
    about: "Mail, calendar and contacts of all your accounts",
    icon: <Mail />,
    pages: [
      { path: "", site: "/engage/mail/inbox", label: "Mail", about: "All your accounts in one inbox", icon: <Mail /> },
      { path: "", site: "/engage/calendar", label: "Calendar", about: "Events here and at Google, and calendars by link", icon: <CalendarDays /> },
      { path: "", site: "/engage/contacts", label: "Contacts", about: "People, here and at Google", icon: <Contact /> },
    ],
  },
  {
    id: "folio",
    label: "Folio",
    about: "Pages for notes and documents",
    icon: <FileText />,
    pages: [{ path: "", site: "/folio", label: "Pages", about: "Written alone or together, space by space", icon: <FileText /> }],
  },
  {
    id: "kinetic",
    label: "Kinetic",
    about: "Workflows that run by themselves",
    icon: <Zap />,
    pages: [
      { path: "", site: "/kinetic", label: "Workflows", about: "What runs by schedule, by event or when something calls", icon: <Zap /> },
      { path: "", site: "/kinetic/approvals", label: "Approvals", about: "Workflows that wait for a decision", icon: <CircleCheckBig /> },
    ],
  },
  {
    id: "layers",
    label: "Layers",
    about: "Diagrams drawn by agents",
    icon: <Workflow />,
    pages: [{ path: "", site: "/layers", label: "Boards", about: "Look at diagrams, comment on them and undo changes", icon: <Workflow /> }],
  },
  {
    id: "keeper",
    label: "Keeper",
    about: "Private bookmarks and shared pin boards",
    icon: <Bookmark />,
    pages: [
      { path: "", site: "/keeper", label: "Boards", about: "Curated links and notes", icon: <Bookmark /> },
      { path: "", site: "/keeper/bookmarks", label: "Bookmarks", about: "Your private library and Chrome sync", icon: <Bookmark /> },
    ],
  },
  {
    id: "membrain",
    label: "Membrain",
    about: "Your assistant, her workers and their screens",
    icon: <Sparkles />,
    pages: [
      { path: "", site: "/membrain", label: "Nora", about: "Your private assistant for everything in the workspace", icon: <Sparkles /> },
      { path: "", site: "/membrain/glance", label: "Glance", about: "Small screens that she made for you", icon: <LayoutDashboard /> },
    ],
  },
  {
    id: "publish",
    label: "Publish",
    about: "Static websites on your own domain",
    icon: <Globe2 />,
    pages: [{ path: "", site: "/publish", label: "Sites", about: "Deployments, previews, domains and analytics", icon: <Globe2 /> }],
  },
  {
    id: "tacktick",
    label: "Tacktick",
    about: "Boards, tickets, todo lists and habits",
    icon: <SquareKanban />,
    pages: [
      { path: "", site: "/tacktick/today", label: "Today", about: "What is due on all your boards", icon: <SquareKanban /> },
      { path: "", site: "/tacktick/habits", label: "Habits", about: "What you do again and again", icon: <Repeat /> },
    ],
  },
  {
    id: "unpack",
    label: "Unpack",
    about: "What you have and where it is",
    icon: <PackageOpen />,
    pages: [{ path: "", site: "/unpack", label: "Inventory", about: "Items, locations and quantities", icon: <PackageOpen /> }],
  },
  {
    id: "twodrive",
    label: "TwoDrive",
    about: "Files, shared drives and server folders",
    icon: <Folder />,
    pages: [{ path: "", site: "/twodrive", label: "Files", about: "My Files, shared drives, mounts and public links", icon: <Folder /> }],
  },
  {
    id: "tworouter",
    label: "TwoRouter",
    about: "One API for all your AI providers",
    icon: <RouteIcon />,
    pages: [
      { path: "/tworouter", label: "Connections", about: "Accounts at AI providers", icon: <RouteIcon /> },
      { path: "/tworouter/usage", label: "Usage", about: "Requests, tokens and cost", icon: <ChartColumn /> },
      { path: "/tworouter/try", label: "Use it", about: "Address for programs, and a chat", icon: <MessageSquare /> },
    ],
  },
];
export const forAdmins: Place[] = [
  { path: "/admin/users", label: "Users", about: "", icon: <Users /> },
  { path: "/admin/workspaces", label: "Workspaces", about: "", icon: <Building2 /> },
  { path: "/admin/plugins", label: "Plugins", about: "", icon: <Plug /> },
  { path: "/admin/log", label: "Log", about: "", icon: <ScrollText /> },
];

export const placeIn = (workspace: WorkspaceId, p: Pick<Place, "path" | "site">) => (p.site ? `${p.site}?workspace=${workspace}` : `/w/${workspace}${p.path}`);
/** Whether an address belongs to another website, so the browser has to load it. */
export const isSite = (to: string) => apps.some((a) => a.pages.some((p) => p.site && to.split(/[/?#]/)[1] === p.site.split("/")[1]));
export const appsOf = (plugins?: PluginInfo[]) => apps.filter((a) => plugins?.some((p) => p.id === a.id && p.enabled));
/** Pages without a place of their own belong to the one above. */
export const placeOf = (pathname: string) => pathname.replace(/\/(connections|jobs)\/.*/, "").replace(/\/+$/, "");

/** The way to a page, for the top of the screen. */
export function wayTo(pathname: string, workspaces: { id: string; name: string }[]): { label: string; href?: string }[] {
  const [, id, rest = ""] = pathname.match(/^\/w\/([^/]+)(\/.*)?$/) ?? [];
  if (!id) {
    const admin = forAdmins.find((p) => pathname.startsWith(p.path));
    if (admin) return [{ label: "Server" }, { label: admin.label }];
    return [{ label: pathname.startsWith("/account") ? "Account" : "Your workspaces" }];
  }
  const way = [{ label: workspaces.find((w) => w.id === id)?.name ?? "Workspace", href: `/w/${id}` }];
  const place = placeOf(rest);
  const app = apps.find((a) => a.pages.some((p) => !p.site && p.path === place));
  if (app) way.push({ label: app.label, href: `/w/${id}${app.pages[0]!.path}` });
  const page = (app?.pages ?? inWorkspace).find((p) => p.path === place);
  if (page) way.push({ label: page.label, href: `/w/${id}${page.path}` });
  // The page itself needs no link, but the list above a single connection does.
  return way.map((w, i) => (i === way.length - 1 && placeOf(pathname) === pathname.replace(/\/+$/, "") ? { label: w.label } : w));
}
