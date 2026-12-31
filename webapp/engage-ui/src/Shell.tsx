import { codeOf, HostProvider, KeysHelp, messageOf, type Space, ToastProvider, useFirstKey, useKeys, useToasts } from "@twodb/app-kit";
import {
  Alert, AppShell, Button, ButtonGroup, Chip, ColorDot, DropZone, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, IconButton, Page, SidebarShell, Stack, Text,
  type SidebarItem, type SidebarSectionData,
} from "@twodb/blocks";
import { useQueryClient } from "@tanstack/react-query";
import {
  Archive, Bell, CalendarDays, Check, ChevronDown, CloudOff, Contact, FileText, Filter, Inbox, Mail, Mails, MessageSquare, OctagonAlert, Plus, RefreshCw, Search, Send, Server, Settings, SlidersHorizontal, Star, Tag, Trash2, TriangleAlert, UserRound, UserRoundX, Users,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router";
import type { LabelRow, Overview } from "./api/engage.ts";
import { CalendarPage } from "./calendar/CalendarPage.tsx";
import { EditCalendar, NewCalendar } from "./calendar/CalendarDialogs.tsx";
import { myCalendars, type Mine } from "./calendar/data.ts";
import { ContactsPage } from "./contacts/ContactsPage.tsx";
import { AREAS, type Host, type Methods } from "./host.ts";
import { MailPage, mailPath, VIEWS } from "./mail/MailPage.tsx";
import { SearchPage } from "./mail/SearchPage.tsx";
import { EngageProvider, useEngage } from "./parts/context.tsx";
import { useQuickAction, useRead } from "./parts/data.ts";
import { Reminders } from "./calendar/Reminders.tsx";
import { shortcuts } from "./parts/keys.ts";
import { EngageBase, useBase, useGo } from "./parts/nav.tsx";
import { takeOrders, type Order } from "./parts/orders.ts";
import { refresh } from "./parts/refresh.ts";
import { AccountsPage } from "./settings/AccountsPage.tsx";
import { AddAccount } from "./settings/connect.tsx";
import { LabelsPage } from "./settings/LabelsPage.tsx";
import { GeneralPage, NotificationsPage, ServerPage } from "./settings/OtherPages.tsx";
import { RulesPage } from "./settings/RulesPage.tsx";
import { SendersPage } from "./settings/SendersPage.tsx";
import { SmsPage } from "./sms/SmsPage.tsx";
import { useWrite, WriteProvider } from "./write/open.tsx";
import { WritePanel } from "./write/WritePanel.tsx";

export interface EngageProps {
  /** Must stay the same object while the workspace and the spaces are the same. */
  host: Host;
  me: Methods["kernel.me"]["result"];
  /** The selected ones; at least one. */
  spaces: Space[];
  /** Above the menu: choosing the workspace and the spaces. */
  above?: ReactNode;
  /** At the end of the menu, such as the way back to the hub. */
  links?: { id: string; label: string; icon: ReactNode; onSelect: () => void }[];
  /** Above the page: what the user should know, such as problems with the sync. */
  notice?: ReactNode;
  /** An app shows what is on the device, so only it knows that the server cannot be reached. */
  offline?: boolean;
  /** Files that are dropped anywhere begin a new mail. */
  dropToWrite?: boolean;
  /** Inside the hub: the route that precedes every Engage address. */
  base?: string;
}

/** All of Engage. It needs a router and a `QueryClientProvider` around it. */
export function Engage({ host, ...rest }: EngageProps) {
  return <HostProvider host={host}><ToastProvider><Start {...rest} /></ToastProvider></HostProvider>;
}

function Start({ me, spaces, offline, ...frame }: Omit<EngageProps, "host">) {
  const start = useRead("start", "engage.start", {});
  if (!start.data) return <Page padding="lg" width="narrow">{start.error ? <Stack gap="md"><Alert tone="danger" icon action={{ label: "Try again", onClick: () => void start.refetch() }}>{messageOf(start.error)}</Alert>{frame.above}</Stack> : <Text variant="muted">Loading…</Text>}</Page>;
  return <EngageBase base={frame.base}><EngageProvider me={me} spaces={spaces} start={start.data}><WriteProvider><Frame {...frame} offline={offline || codeOf(start.error) === "offline"} /></WriteProvider></EngageProvider></EngageBase>;
}

const VIEWS_WITH_DRAFTS: Record<string, string> = { ...VIEWS, drafts: "Drafts" };
const viewIcons: Record<string, ReactNode> = { inbox: <Inbox />, starred: <Star />, snoozed: <Bell />, drafts: <FileText />, sent: <Send />, archive: <Archive />, all: <Mails />, spam: <OctagonAlert />, trash: <Trash2 /> };
const settings = [
  { id: "/settings/accounts", label: "Accounts", icon: <UserRound /> },
  { id: "/settings/labels", label: "Labels", icon: <Tag /> },
  { id: "/settings/rules", label: "Rules", icon: <Filter /> },
  { id: "/settings/senders", label: "Blocked senders", icon: <UserRoundX /> },
  { id: "/settings/notifications", label: "Notifications", icon: <Bell /> },
  { id: "/settings/general", label: "General", icon: <SlidersHorizontal /> },
];
const number = (n: number) => (n ? (n > 999 ? "999+" : String(n)) : undefined);
const unreadMail = (s: Overview, account?: string) => s.unread.filter((u) => u.account && (!account || u.account === account)).reduce((n, u) => n + u.count, 0);
const unreadSms = (s: Overview) => s.unread.filter((u) => u.line).reduce((n, u) => n + u.count, 0);

function Frame({ above, links = [], notice, offline, dropToWrite }: Omit<EngageProps, "host" | "me" | "spaces" | "offline"> & { offline: boolean }) {
  const { host, me, start } = useEngage();
  const client = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const go = useGo();
  const { write, mailto, drop } = useWrite();
  const { runLast } = useToasts();
  const [help, setHelp] = useState(false);
  const { pathname, search } = location;
  const basePath = useBase();
  const pathOf = (path: string) => `${basePath}${path}`;
  const query = useMemo(() => new URLSearchParams(search), [search]);
  const writing = query.get("write");
  const localPath = pathname.startsWith(basePath) ? pathname.slice(basePath.length) || "/" : pathname;
  const area = localPath.split("/")[1] || "mail";
  const currentAccount = query.get("account") ?? "";

  useEffect(() => host.onChange((areas) => void refresh(client, areas)), [host, client]);
  useEffect(() => void host.push?.state().catch(() => {}), [host]);
  const look = useQuickAction(async () => { await host.call("engage.account.refresh", { account: query.get("account") }); await refresh(client, AREAS); }, []);
  useEffect(() => { const n = unreadMail(start); document.title = `${n ? `(${n}) ` : ""}Engage`; }, [start]);
  const openSearch = useCallback(() => go("/search"), [go]);
  useKeys({ c: () => write(), "/": openSearch, "?": () => setHelp(true), z: runLast, "g i": () => go("/mail/inbox"), "g c": () => go("/calendar"), "g p": () => go("/contacts"), "g m": () => (start.lines.length ? go("/sms") : undefined) });
  useFirstKey();

  const to = (path: string) => go(path);
  const order = (o: Order) => {
    if (typeof o === "object") return mailto(o.mailto);
    if (o === "write") write();
    else if (o === "look") look.run();
    else if (o === "search") openSearch();
    else if (o === "keys") setHelp(true);
    else if (o === "settings") go("/settings/accounts");
    else if (o !== "sms" || start.lines.length) go(o === "mail" ? "/mail/inbox" : `/${o}`);
  };
  const orders = useRef(order);
  orders.current = order;
  useEffect(() => takeOrders((o) => orders.current(o)), []);

  const areas = [
    { id: "/mail/inbox", label: "Mail", icon: <Mail />, active: area === "mail" || area === "search" },
    { id: "/calendar", label: "Calendar", icon: <CalendarDays />, active: area === "calendar" },
    { id: "/contacts", label: "Contacts", icon: <Contact />, active: area === "contacts" },
    ...(start.lines.length ? [{ id: "/sms", label: "Messages", icon: <MessageSquare />, active: area === "sms" }] : []),
  ];
  const [calendars, calendarDialogs] = useCalendarMenu();
  const sections: SidebarSectionData[] = area === "calendar" ? calendars : area === "settings" ? [{ id: "settings", label: "Settings", items: [...settings, ...(me.super_admin ? [{ id: "/settings/server", label: "Server", icon: <Server /> }] : [])].map((s) => ({ ...s, active: localPath === s.id, onSelect: () => to(s.id) })) }] : area === "mail" || area === "search" ? mailMenu(start, localPath, query, to) : area === "contacts" ? contactsMenu(start, localPath, query, to) : area === "sms" ? smsMenu(start, localPath, query, to) : [];
  const activeId = [...sections.flatMap((s) => s.items ?? []), ...areas].find((item) => item.active || item.id === localPath)?.id ?? (area === "search" ? "/search" : area === "settings" ? "/settings/accounts" : pathname);

  const body = <SidebarShell
    sidebar={{
      title: "Engage", defaultWidth: 244,
      actions: [{ label: "Accounts", icon: <AccountSwitcher account={currentAccount} onAccount={(account) => { const next = new URLSearchParams(query); if (account) next.set("account", account); else next.delete("account"); go(`${localPath}${next.size ? `?${next}` : ""}`); }} /> }],
      toolbar: <Stack gap="sm">{above}<ButtonGroup aria-label="Engage area" width="full" size="sm">{areas.map((item) => <Button key={item.id} variant="secondary" label="hidden" active={item.active} aria-label={item.label} title={item.label} aria-pressed={item.active} onClick={() => to(item.id)}>{item.icon}<Text as="span" type="body">{item.label}</Text></Button>)}</ButtonGroup></Stack>,
      sections, activeId,
      footerItems: [{ id: "/search", label: "Search everything", icon: <Search />, active: area === "search", onSelect: () => to("/search") }, { id: "/settings", label: "Settings", icon: <Settings />, active: area === "settings", onSelect: () => to("/settings/accounts") }, ...links.map((l) => ({ ...l, active: false, onSelect: l.onSelect }))],
    }}
    contentScroll="hidden"
    way={[{ label: "Engage", href: pathOf("/mail/inbox") }, { label: area === "sms" ? "Messages" : area[0]!.toUpperCase() + area.slice(1) }]}
    actions={<>{offline ? <Chip readOnly dot size="sm" tone="warning" icon={<CloudOff />}>Offline</Chip> : <Chip readOnly dot size="sm" tone="success" icon={<Check />}>Up to date</Chip>}{area === "search" ? null : <Button variant="control" size="compact" label="responsive" aria-label="Search" onClick={openSearch}><Search /><Text as="span" type="body">Search</Text></Button>}<IconButton label="Look for new mail" disabled={look.busy} aria-busy={look.busy} onClick={() => look.run()}><RefreshCw /></IconButton></>}
  >
    {notice}<Reminders />{start.accounts.length === 0 && (area === "mail" || area === "search") ? <NoAccounts /> : <Pages />}
  </SidebarShell>;
  return <AppShell>{dropToWrite ? <DropZone label="Drop files to send them" onFiles={drop}>{body}</DropZone> : body}{writing ? <WritePanel key={writing} id={writing} /> : null}{calendarDialogs}{help ? <KeysHelp shortcuts={shortcuts(start.lines.length > 0)} onClose={() => setHelp(false)} /> : null}<Mailto onOpen={(rest) => void navigate(`${localPath}${rest}`, { replace: true })} /></AppShell>;
}

function AccountSwitcher({ account, onAccount }: { account: string; onAccount: (id: string) => void }) {
  const { start } = useEngage();
  const [open, setOpen] = useState(false);
  const current = start.accounts.find((a) => a.id === account);
  const choose = (id: string) => { setOpen(false); onAccount(id); };
  return <DropdownMenu open={open} onOpenChange={setOpen}>
    <DropdownMenuTrigger asChild><IconButton size="sm" label="Accounts" active={open}><ColorDot color={current?.color ?? "#5672a9"} /><ChevronDown /></IconButton></DropdownMenuTrigger>
    <DropdownMenuContent align="end" size="md">
      <DropdownMenuItem onSelect={() => choose("")}><Mails /><Stack grow gap="none"><Text type="body-bold" truncate>All accounts</Text><Text variant="caption" truncate>Every connected account</Text></Stack>{!account ? <Check /> : null}</DropdownMenuItem>
      {start.accounts.map((a) => <DropdownMenuItem key={a.id} onSelect={() => choose(a.id)}><ColorDot color={a.color} /><Stack grow gap="none"><Text type="body-bold" truncate>{a.name}</Text><Text variant="caption" truncate>{a.address}</Text></Stack>{account === a.id ? <Check /> : null}</DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>;
}

function Mailto({ onOpen }: { onOpen: (rest: string) => void }) {
  const { mailto } = useWrite();
  const { search } = useLocation();
  const link = new URLSearchParams(search).get("mailto");
  useEffect(() => {
    if (!link) return;
    onOpen("");
    const timer = setTimeout(() => mailto(link), 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each link
  }, [link]);
  return null;
}

function mailMenu(start: Overview, pathname: string, query: URLSearchParams, to: (path: string) => void): SidebarSectionData[] {
  const view = pathname.startsWith("/mail") ? pathname.split("/")[2] || "inbox" : "inbox";
  const [account, selected] = [query.get("account"), query.get("label")];
  const item = (v: string): SidebarItem => ({ id: `view ${v}`, label: VIEWS_WITH_DRAFTS[v]!, icon: viewIcons[v], active: view === v && !selected, badge: v === "inbox" ? number(unreadMail(start, account ?? undefined)) : undefined, onSelect: () => to(mailPath({ view: v, account })) });
  const items = ["inbox", "starred", "snoozed", "sent", "drafts", "archive", "all", "spam", "trash"].map(item);
  const parents = new Map<string, LabelRow[]>();
  for (const l of start.labels) parents.set(l.inside ?? "", [...(parents.get(l.inside ?? "") ?? []), l]);
  const labelItem = (l: LabelRow): SidebarItem => ({ id: `label ${l.id}`, label: l.name, icon: <ColorDot color={l.color} size="sm" />, active: selected === l.id, defaultExpanded: true, children: (parents.get(l.id) ?? []).sort((a, b) => a.position - b.position).map(labelItem), onSelect: () => to(mailPath({ view: "inbox", account, label: l.id })) });
  return [
    { id: "mail", label: "Mail", items },
    { id: "labels", label: "Labels", actionsPinned: true, actions: [{ label: "New label", icon: <Plus />, onClick: () => to("/settings/labels") }], items: (parents.get("") ?? []).sort((a, b) => a.position - b.position).map(labelItem) },
  ];
}

function contactsMenu(start: Overview, pathname: string, query: URLSearchParams, to: (path: string) => void): SidebarSectionData[] {
  const selected = query.get("label");
  const group = (id: string, name: string): SidebarItem => ({ id: `group ${id}`, label: name, icon: <ColorDot color="#5672a9" size="sm" />, active: selected === id, onSelect: () => to(`/contacts?label=${encodeURIComponent(id)}`) });
  const groups = start.groups.map((g) => group(g.id, g.name));
  return [
    { id: "people", label: "People", items: [{ id: "/contacts", label: "All people", icon: <Users />, active: pathname === "/contacts" && !selected, onSelect: () => to("/contacts") }, { id: "favourites", label: "Favourites", icon: <Star />, active: selected === "starred", onSelect: () => to("/contacts?label=starred") }] },
    { id: "contact-labels", label: "Labels", items: groups },
  ];
}

function smsMenu(start: Overview, _pathname: string, query: URLSearchParams, to: (path: string) => void): SidebarSectionData[] {
  const selected = query.get("label");
  const view = query.get("view") ?? "inbox";
  const item = (v: string): SidebarItem => ({ id: `sms ${v}`, label: v === "inbox" ? "Inbox" : v === "spam" ? "Spam" : "Trash", icon: viewIcons[v], active: !selected && view === v, badge: v === "inbox" ? number(unreadSms(start)) : undefined, onSelect: () => to(`/sms${v === "inbox" ? "" : `?view=${v}`}`) });
  const parents = new Map<string, LabelRow[]>();
  for (const l of start.labels) parents.set(l.inside ?? "", [...(parents.get(l.inside ?? "") ?? []), l]);
  const labelItem = (l: LabelRow): SidebarItem => ({ id: `sms label ${l.id}`, label: l.name, icon: <ColorDot color={l.color} size="sm" />, active: selected === l.id, defaultExpanded: true, children: (parents.get(l.id) ?? []).map(labelItem), onSelect: () => to(`/sms?label=${l.id}`) });
  return [{ id: "my-messages", label: "My messages", items: ["inbox", "spam", "trash"].map(item) }, { id: "message-labels", label: "Labels", items: (parents.get("") ?? []).map(labelItem) }];
}

function useCalendarMenu(): [SidebarSectionData[], ReactNode] {
  const { host, start, me } = useEngage();
  const [add, setAdd] = useState(false);
  const [edit, setEdit] = useState<Mine>();
  const show = useQuickAction((c: Mine) => host.call("engage.calendar.view", { view: { ...(c.view ?? { calendar_id: c.calendar.id, user_id: me.user, color: null, reminders: [] }), shown: !c.shown } }), ["calendar"]);
  const items: SidebarItem[] = myCalendars(start.calendars, start.calendar_views, me.user).map((c) => ({ id: `calendar ${c.calendar.id}`, label: c.calendar.name, icon: <ColorDot color={c.shown ? c.color : "#a1a1aa"} />, description: c.shown ? undefined : "Hidden", meta: c.calendar.problem ? <TriangleAlert aria-label="Problem" /> : undefined, onSelect: () => show.run(c), actionsPinned: true, actions: <IconButton size="sm" label={`Settings of ${c.calendar.name}`} onClick={() => setEdit(c)}><Settings /></IconButton> }));
  return [[{ id: "my-calendar", label: "My calendar", actions: [{ label: "Add a calendar", icon: <Plus />, onClick: () => setAdd(true) }], actionsPinned: true, items, empty: "No calendars yet" }], <>{add ? <NewCalendar onClose={() => setAdd(false)} /> : null}{edit ? <EditCalendar of={edit} onClose={() => setEdit(undefined)} /> : null}</>];
}

function Pages() {
  const { start } = useEngage();
  const base = useBase();
  const page = (content: ReactNode) => <Page width="narrow" padding="lg">{content}</Page>;
  return <Routes>
    <Route path="mail/:view/:thread?" element={<MailPage />} /><Route path="mail" element={<Navigate to={`${base}/mail/inbox`} replace />} />
    <Route path="search" element={<SearchPage />} />
    <Route path="calendar/:view?/:date?" element={<CalendarPage />} />
    <Route path="contacts/:id?" element={<ContactsPage />} />
    {start.lines.length ? <Route path="sms/:id?" element={<SmsPage />} /> : null}
    <Route path="settings/accounts" element={page(<AccountsPage />)} />
    <Route path="settings/labels" element={page(<LabelsPage />)} />
    <Route path="settings/rules" element={page(<RulesPage />)} />
    <Route path="settings/senders" element={page(<SendersPage />)} />
    <Route path="settings/notifications" element={page(<NotificationsPage />)} />
    <Route path="settings/general" element={page(<GeneralPage />)} />
    <Route path="settings/server" element={page(<ServerPage />)} />
    <Route path="settings/*" element={<Navigate to="/settings/accounts" replace />} />
    <Route path="write/:draft" element={<OldWrite />} />
    <Route path="*" element={<Navigate to={`${base}/mail/inbox`} replace />} />
  </Routes>;
}
function OldWrite() { const { draft } = useParams(); const base = useBase(); return <Navigate to={`${base}/mail/inbox?write=${draft}`} replace />; }
function NoAccounts() { const [add, setAdd] = useState(false); return <><EmptyState size="fill" icon={<Mail />} title="No mail account yet" description="Add Gmail or another account. Only you can see its mail." action={<Button onClick={() => setAdd(true)}><Plus /> Add an account</Button>} />{add ? <AddAccount onClose={() => setAdd(false)} /> : null}</>; }
