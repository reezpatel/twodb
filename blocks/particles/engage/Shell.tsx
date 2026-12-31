import { Archive, Bell, CalendarDays, Check, CloudOff, Contact, FileText, Filter, Inbox, Mail, Mails, MessageSquare, OctagonAlert, Plus, RefreshCw, Search, Send, Settings, Star, Tag, Trash2, UserRound, UserRoundX, Users } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Alert, Button, ButtonGroup, Chip, ColorDot, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, EmptyState, SidebarShell, Skeleton, Stack, Text } from "../../src";
import { open } from "../particle";
import { Toasts } from "../parts/toasts";
import type { SidebarItem } from "../../src/sidebar/types";
import { accounts, colors } from "./mock";
import type { LoadedProps, ScreenProps } from "./types";

export const root = "/engage";
export const writePath = `${root}/mail/inbox?write=new`;
const viewIcons: Record<string, ReactNode> = { inbox: <Inbox />, starred: <Star />, snoozed: <Bell />, drafts: <FileText />, sent: <Send />, archive: <Archive />, all: <Mails />, spam: <OctagonAlert />, trash: <Trash2 /> };

export function areaOf(page: string) {
  if (page.includes("/calendar")) return "Calendar";
  if (page.includes("/contacts")) return "Contacts";
  if (page.includes("/sms")) return "Messages";
  if (page.includes("/settings")) return "Settings";
  if (page.includes("/search")) return "Search";
  return "Mail";
}

export function Shell({ page, query, state, children }: { page: string; query: URLSearchParams; state: string | null; children: ReactNode }) {
  const area = areaOf(page);
  const account = query.get("account") ?? "";
  const select = (id: string) => open(id);
  const main = [
    { id: `${root}/mail/inbox`, label: "Mail", icon: <Mail /> },
    { id: `${root}/calendar/week`, label: "Calendar", icon: <CalendarDays /> },
    { id: `${root}/contacts`, label: "Contacts", icon: <Contact /> },
    { id: `${root}/sms`, label: "Messages", icon: <MessageSquare /> },
  ];
  const mail = [
    ["inbox", "Inbox"], ["starred", "Starred"], ["snoozed", "Snoozed"], ["drafts", "Drafts"], ["sent", "Sent"], ["archive", "Archive"], ["all", "All mail"], ["spam", "Spam"], ["trash", "Trash"],
  ].map(([id, label]) => ({ id: `${root}/mail/${id}`, label: label!, icon: viewIcons[id!], badge: id === "inbox" ? "2" : undefined }));
  const label = (id: string, name: string, color: string, children?: SidebarItem[]): SidebarItem => ({ id: `${root}/mail/inbox?label=${id}`, label: name, icon: <ColorDot color={color} size="sm" />, children, defaultExpanded: true });
  const labels = [
    { id: "Product", name: "Product", color: colors.team, children: ["Releases", "Research"] },
    { id: "Design", name: "Design", color: colors.travel },
    { id: "Invoices", name: "Invoices", color: colors.work },
    { id: "Personal", name: "Personal", color: colors.family, children: ["Family", "Friends"] },
    { id: "Travel", name: "Travel", color: colors.travel },
  ];
  const mailSections = [
    { id: "mail", label: "Mail", items: mail },
    { id: "labels", label: "Labels", actions: [{ label: "New label", icon: <Plus />, onClick: () => open(`${root}/settings/labels?dialog=label`) }], items: labels.map((item) => label(item.id, item.name, item.color, item.children?.map((child) => label(`${item.id}/${child}`, child, item.color)))) },
  ];
  const settings = [
    ["accounts", "Accounts", <UserRound />], ["labels", "Labels", <Tag />], ["rules", "Rules", <Filter />], ["senders", "Blocked senders", <UserRoundX />], ["notifications", "Notifications", <Bell />], ["general", "General", <Settings />],
  ].map(([id, label, icon]) => ({ id: `${root}/settings/${id}`, label: label as string, icon: icon as ReactNode }));
  const items = area === "Mail" || area === "Search" ? mail : area === "Calendar" ? [
    { id: `${root}/calendar/week`, label: "Personal", icon: <ColorDot color={colors.personal} size="sm" /> },
    { id: `${root}/calendar/week?calendar=work`, label: "North Studio", icon: <ColorDot color={colors.team} size="sm" /> },
    { id: `${root}/calendar/week?calendar=family`, label: "Family & friends", icon: <ColorDot color={colors.family} size="sm" /> },
    { id: `${root}/calendar/week?dialog=calendar`, label: "Add a calendar", icon: <Plus /> },
  ] : area === "Contacts" ? [
    { id: `${root}/contacts`, label: "Everyone", icon: <Users /> },
    { id: `${root}/contacts?group=starred`, label: "Favourites", icon: <Star /> },
    { id: `${root}/contacts?group=Work`, label: "Work", icon: <Users /> },
    { id: `${root}/contacts?group=Friends`, label: "Friends", icon: <Users /> },
    { id: `${root}/contacts?dialog=group`, label: "New group", icon: <Plus /> },
  ] : area === "Messages" ? [
    { id: `${root}/sms`, label: "Inbox", icon: <Inbox /> },
    { id: `${root}/sms?view=spam`, label: "Spam", icon: <OctagonAlert /> },
    { id: `${root}/sms?view=trash`, label: "Trash", icon: <Trash2 /> },
  ] : settings;
  const contactSections = [
    { id: "people", label: "People", items: [
      { id: `${root}/contacts`, label: "All people", icon: <Users /> },
      { id: `${root}/contacts?label=Favourites`, label: "Favourites", icon: <Star /> },
    ] },
    { id: "contact-labels", label: "Labels", actions: [{ label: "New label", icon: <Plus />, onClick: () => open(`${root}/contacts?dialog=group`) }], items: [
      { id: `${root}/contacts?label=Work`, label: "Work", icon: <ColorDot color={colors.work} size="sm" />, defaultExpanded: true, children: [{ id: `${root}/contacts?label=Studio`, label: "Studio", icon: <ColorDot color={colors.team} size="sm" /> }] },
      { id: `${root}/contacts?label=Personal`, label: "Personal", icon: <ColorDot color={colors.family} size="sm" />, defaultExpanded: true, children: [
        { id: `${root}/contacts?label=Family`, label: "Family", icon: <ColorDot color={colors.family} size="sm" /> },
        { id: `${root}/contacts?label=Friends`, label: "Friends", icon: <ColorDot color={colors.personal} size="sm" /> },
      ] },
    ] },
  ];
  const messageLabels = [
    { id: "Personal", color: colors.family, children: [{ id: "Friends", color: colors.personal }, { id: "Deliveries", color: colors.travel }] },
    { id: "Work", color: colors.work, children: [{ id: "Studio", color: colors.team }, { id: "Codes", color: colors.travel }] },
  ];
  const messageSections = [
    { id: "my-messages", label: "My messages", items },
    { id: "message-labels", label: "Labels", actions: [{ label: "New label", icon: <Plus />, onClick: () => open(`${root}/settings/labels?dialog=label`) }], items: messageLabels.map((item) => ({ id: `${root}/sms?label=${item.id}`, label: item.id, icon: <ColorDot color={item.color} size="sm" />, defaultExpanded: true, children: item.children.map((child) => ({ id: `${root}/sms?label=${child.id}`, label: child.id, icon: <ColorDot color={child.color} size="sm" /> })) })) },
  ];
  const sections = area === "Mail" || area === "Search" ? mailSections : area === "Calendar" ? [{ id: "my-calendar", label: "My calendar", items }] : area === "Contacts" ? contactSections : area === "Messages" ? messageSections : undefined;
  const activeId = (() => {
    const find = (list: SidebarItem[]): string | undefined => { for (const item of list) { if (item.id === page || item.id.startsWith(`${page}?`)) return item.id; const nested = item.children ? find(item.children) : undefined; if (nested) return nested; } };
    return find(sections?.flatMap((section) => section.items ?? []) ?? items) ?? page;
  })();
  return <Toasts><SidebarShell
    sidebar={{
      title: "Engage", defaultWidth: 244,
      actions: [{ label: "Accounts", icon: <AccountSwitcher account={account} /> }],
      toolbar: <ButtonGroup aria-label="Engage area" width="full" size="sm">{main.map((item) => <Button key={item.id} variant="secondary" active={item.label === area} aria-label={item.label} title={item.label} aria-pressed={item.label === area} onClick={() => select(item.id)}>{item.icon}<span className="sr-only">{item.label}</span></Button>)}</ButtonGroup>,
      items: sections ? undefined : items, sections, activeId, onSelect: (item) => select(item.id),
      footerItems: [{ id: `${root}/search`, label: "Search everything", icon: <Search /> }, { id: `${root}/settings/accounts`, label: "Settings", icon: <Settings /> }],
    }}
    way={[{ label: "Engage", href: `#${root}/mail/inbox` }, { label: area }]}
    contentScroll="hidden"
    actions={<>{state === "offline" ? <Chip readOnly dot size="sm" tone="warning" icon={<CloudOff />}>Offline</Chip> : <Chip readOnly dot size="sm" tone="success" icon={<Check />}>Up to date</Chip>}<Button variant="control" size="compact" onClick={() => open(`${root}/search`)}><Search /><Text as="span" className="hidden sm:inline">Search</Text></Button><Button variant="quiet" size="compact" aria-label="Refresh" onClick={() => {}}><RefreshCw /></Button></>}
  >{children}</SidebarShell></Toasts>;
}

export function Loaded({ state, children, empty, title }: LoadedProps & { children: ReactNode }) {
  if (state === "loading") return <div className="flex min-h-0 flex-1 flex-col" role="status" aria-label={`Loading ${title}`}>
    <div className="flex items-center gap-3 border-b border-outline p-3"><Skeleton className="h-6 w-40" /><Skeleton className="ml-auto h-6 w-20" /></div>
    {Array.from({ length: 6 }, (_, i) => <div key={i} className="flex gap-3 border-b border-outline p-4"><Skeleton className="size-9 shrink-0 rounded-full" /><div className="grid flex-1 gap-2"><Skeleton className="h-4 w-2/5" /><Skeleton className="h-3 w-4/5" /><Skeleton className="h-3 w-3/5" /></div></div>)}
  </div>;
  if (state === "error") return <Stack padding="lg" grow><Alert tone="danger" icon title={`Couldn’t load ${title.toLowerCase()}`} action={{ label: "Try again", onClick: () => {} }}>The connection was interrupted. Nothing you changed has been lost.</Alert></Stack>;
  if (state === "empty" || state === "first-run") return empty ?? <EmptyState size="fill" icon={<Inbox />} title={state === "first-run" ? "Welcome to Engage" : "Nothing here"} description={state === "first-run" ? "Connect an account to bring your mail, calendar and contacts together." : "There’s nothing to show in this view."} action={state === "first-run" ? <Button onClick={() => open(`${root}/settings/accounts?dialog=account`)}><Plus />Connect an account</Button> : undefined} />;
  return <>{children}</>;
}

export function Notice({ state }: { state: string | null }) {
  if (state === "sign-in") return <Alert tone="warning" icon title="Google access ends soon" action={{ label: "Sign in again", onClick: () => open(`${root}/settings/accounts?dialog=account`) }}>Reconnect North Studio within two days to keep mail, calendars and contacts up to date.</Alert>;
  if (state === "offline") return <Alert tone="info" icon>You’re offline. Reading and changes still work; messages will send when you reconnect.</Alert>;
  if (state === "save-error") return <Alert tone="danger" icon title="A change couldn’t be saved" action={{ label: "Try again", onClick: () => {} }}>We’ll keep your local change and try again.</Alert>;
  return null;
}

export function MailActions({ go }: Pick<ScreenProps, "go">) {
  return <><Button size="sm" variant="secondary" onClick={() => go(`${root}/mail/archive`)}><Archive />Archive</Button><Button size="sm" variant="quiet" onClick={() => {}}><Bell />Snooze</Button><Button size="sm" variant="quiet" onClick={() => {}}><Tag />Label</Button><Button size="sm" variant="quiet" onClick={() => {}}><Trash2 />Trash</Button></>;
}



function AccountSwitcher({ account }: { account: string }) {
  const [open, setOpen] = useState(false);
  const current = accounts.find((item) => item.id === account);
  const choose = (id: string) => { openAccount(id); setOpen(false); };
  return <DropdownMenu open={open} onOpenChange={setOpen}>
    <DropdownMenuTrigger asChild><span><ColorDot color={current?.color ?? colors.personal} /></span></DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-72">
      <DropdownMenuItem onSelect={() => choose("")}><span className="typ-body flex min-w-0 flex-1 items-center gap-2"><ColorDot color={colors.personal} /><span className="typ-body min-w-0 flex-1"><Text type="body-bold" truncate>All accounts</Text><Text variant="caption" truncate>Both mail accounts</Text></span>{!account ? <Check /> : null}</span></DropdownMenuItem>
      <DropdownMenuSeparator />
      {accounts.map((item) => <DropdownMenuItem key={item.id} onSelect={() => choose(item.id)}><span className="typ-body flex min-w-0 flex-1 items-center gap-2"><ColorDot color={item.color} /><span className="typ-body min-w-0 flex-1"><Text type="body-bold" truncate>{item.name}</Text><Text variant="caption" truncate>{item.address}</Text></span>{account === item.id ? <Check /> : null}</span></DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>;
}

function openAccount(account: string) {
  const current = window.location.hash.slice(1).split("?");
  const query = new URLSearchParams(current[1] ?? "");
  if (account) query.set("account", account); else query.delete("account");
  const page = current[0]?.startsWith(`${root}/mail/`) ? current[0] : `${root}/mail/inbox`;
  open(`${page}${query.size ? `?${query}` : ""}`);
}
