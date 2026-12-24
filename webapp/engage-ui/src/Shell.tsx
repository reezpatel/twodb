import {
  Alert, AppShell, AppShellBody, AppShellHeader, AppShellMain, Badge, Button, ColorDot, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, EmptyState, IconButton, Page, Row, Rows, Section, Sidebar, Spacer, Stack, Text,
  useLargeViewport, type SidebarItem, type SidebarSectionData,
} from "@twodb/blocks";
import { useQueryClient } from "@tanstack/react-query";
import {
  Archive, Bell, CalendarDays, Clock, Contact, FileText, Filter, Inbox, Mail, Mails, Menu, MessageSquare, OctagonAlert, Pencil, Plus, RefreshCw, Search, Send, Server, Settings, SlidersHorizontal, Star, Tag, Trash2, TriangleAlert, UserRound, UserRoundX,
} from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router";
import type { Overview } from "./api/engage.ts";
import { CalendarPage } from "./calendar/CalendarPage.tsx";
import { EditCalendar, NewCalendar } from "./calendar/CalendarDialogs.tsx";
import { myCalendars, type Mine } from "./calendar/data.ts";
import { ContactsPage } from "./contacts/ContactsPage.tsx";
import { AREAS, codeOf, messageOf, type Host, type Methods } from "./host.ts";
import { tree } from "./lib/threads.ts";
import { MailPage, mailPath, VIEWS } from "./mail/MailPage.tsx";
import { SearchPage } from "./mail/SearchPage.tsx";
import { EngageProvider, HostProvider, useEngage, type Space } from "./parts/context.tsx";
import { useQuickAction, useRead } from "./parts/data.ts";
import { SHORTCUTS, useFirstKey, useKeys } from "./parts/keys.ts";
import { useGo } from "./parts/nav.ts";
import { refresh } from "./parts/refresh.ts";
import { ToastProvider, useToasts } from "./parts/toasts.tsx";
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
}

/**
 * All of Engage. It needs a router (`BrowserRouter`, ..) and a `QueryClientProvider` around it. With another
 * workspace or other spaces, give it another `key`, so nothing goes to the wrong place.
 */
export function Engage({ host, me, spaces, above, links }: EngageProps) {
  return (
    <HostProvider host={host}>
      <ToastProvider>
        <Start {...{ me, spaces, above, links }} />
      </ToastProvider>
    </HostProvider>
  );
}

function Start({ me, spaces, above, links }: Omit<EngageProps, "host">) {
  const start = useRead("start", "engage.start", {});
  if (!start.data) {
    return (
      <Page padding="lg" width="narrow">
        {start.error ? (
          <Stack gap="md">
            <Alert tone="danger" icon action={{ label: "Try again", onClick: () => void start.refetch() }}>
              {messageOf(start.error)}
            </Alert>
            {above}
          </Stack>
        ) : (
          <Text variant="muted">Loading…</Text>
        )}
      </Page>
    );
  }
  return (
    <EngageProvider me={me} spaces={spaces} start={start.data}>
      <WriteProvider>
        <Frame above={above} links={links} offline={codeOf(start.error) === "offline"} />
      </WriteProvider>
    </EngageProvider>
  );
}

const icons: Record<string, ReactNode> = { inbox: <Inbox />, starred: <Star />, snoozed: <Clock />, sent: <Send />, archive: <Archive />, all: <Mails />, spam: <OctagonAlert />, trash: <Trash2 /> };
const settings = [
  { id: "/settings/accounts", label: "Accounts", icon: <UserRound /> },
  { id: "/settings/labels", label: "Labels", icon: <Tag /> },
  { id: "/settings/rules", label: "Rules", icon: <Filter /> },
  { id: "/settings/senders", label: "Senders", icon: <UserRoundX /> },
  { id: "/settings/notifications", label: "Notifications", icon: <Bell /> },
  { id: "/settings/general", label: "General", icon: <SlidersHorizontal /> },
];
const unreadMail = (s: Overview, account?: string) => s.unread.filter((u) => u.account && (!account || u.account === account)).reduce((n, u) => n + u.count, 0);
const unreadSms = (s: Overview) => s.unread.filter((u) => u.line).reduce((n, u) => n + u.count, 0);
const number = (n: number) => (n ? (n > 999 ? "999+" : String(n)) : undefined);

function Frame({ above, links = [], offline }: Pick<EngageProps, "above" | "links"> & { offline: boolean }) {
  const { host, me, start } = useEngage();
  const client = useQueryClient();
  const large = useLargeViewport();
  const location = useLocation();
  const navigate = useNavigate();
  const go = useGo();
  const { write } = useWrite();
  const { runLast } = useToasts();
  const [menu, setMenu] = useState(false);
  const [help, setHelp] = useState(false);
  const { pathname, search } = location;
  const query = new URLSearchParams(search);
  const writing = query.get("write");
  const area = pathname.split("/")[1] || "mail";

  useEffect(() => host.onChange((areas) => void refresh(client, areas)), [host, client]);
  const look = useQuickAction(async () => {
    await host.call("engage.account.refresh", { account: query.get("account") });
    await refresh(client, AREAS);
  }, []);
  useEffect(() => {
    const n = unreadMail(start);
    document.title = `${n ? `(${n}) ` : ""}Engage`;
  }, [start]);

  const openSearch = useCallback(() => go("/search"), [go]);
  useKeys({ c: () => write(), "/": openSearch, "?": () => setHelp(true), z: runLast, "g i": () => go("/mail/inbox"), "g c": () => go("/calendar"), "g p": () => go("/contacts"), "g m": () => go("/sms") });
  useFirstKey();

  const to = (path: string) => {
    setMenu(false);
    go(path);
  };
  const areas = [
    { id: "/mail", label: "Mail", icon: <Mail />, badge: number(unreadMail(start)) },
    { id: "/calendar", label: "Calendar", icon: <CalendarDays /> },
    { id: "/contacts", label: "Contacts", icon: <Contact /> },
    { id: "/sms", label: "SMS", icon: <MessageSquare />, badge: number(unreadSms(start)) },
  ].map((a) => ({ ...a, active: a.id === `/${area}`, onSelect: () => to(a.id) }));

  const [calendars, dialogs] = useCalendarMenu();
  const sections: SidebarSectionData[] =
    area === "calendar" ? calendars : area === "settings" ? [{ id: "settings", label: "Settings", items: [...settings, ...(me.super_admin ? [{ id: "/settings/server", label: "Server", icon: <Server /> }] : [])].map((s) => ({ ...s, active: pathname === s.id, onSelect: () => to(s.id) })) }] : area === "mail" || area === "search" ? mailMenu(start, pathname, query, to) : [];
  const startWriting = () => {
    setMenu(false);
    write();
  };
  return (
    <AppShell>
      <AppShellBody>
        <Sidebar
          title="Engage"
          variant="responsive"
          open={menu}
          onOpenChange={setMenu}
          resizable={false}
          toolbar={
            <Stack gap="sm">
              {above}
              <Button width="full" onClick={startWriting}>
                <Pencil /> Write
              </Button>
            </Stack>
          }
          items={areas}
          sections={sections}
          footerItems={[
            { id: "/settings", label: "Settings", icon: <Settings />, active: area === "settings", onSelect: () => to("/settings/accounts") },
            ...links.map((l) => ({ ...l, active: false, onSelect: l.onSelect })),
          ]}
        />
        <AppShellMain>
          <AppShellHeader bordered size="lg">
            {large ? null : (
              <IconButton label="Menu" size="lg" onClick={() => setMenu(true)}>
                <Menu />
              </IconButton>
            )}
            {area === "search" ? null : (
              <Button variant="control" size="compact" aria-label="Search everything" onClick={openSearch}>
                <Search /> Search
              </Button>
            )}
            <Spacer />
            {offline ? (
              <Badge size="sm" tone="warning" icon={<TriangleAlert />}>
                Offline
              </Badge>
            ) : null}
            <IconButton label="Look for new mail" size="lg" disabled={look.busy} aria-busy={look.busy} onClick={() => look.run()}>
              <RefreshCw />
            </IconButton>
          </AppShellHeader>
          <Stack as="main" grow fill>
            {start.accounts.length === 0 && (area === "mail" || area === "search") ? <NoAccounts /> : <Pages />}
          </Stack>
        </AppShellMain>
        {writing ? <WritePanel key={writing} id={writing} /> : null}
      </AppShellBody>
      {dialogs}
      {help ? <Help onClose={() => setHelp(false)} /> : null}
      <Mailto onOpen={(rest) => void navigate(`${pathname}${rest}`, { replace: true })} />
    </AppShell>
  );
}

function Pages() {
  const page = (content: ReactNode) => (
    <Page width="narrow" padding="lg">
      {content}
    </Page>
  );
  return (
    <Routes>
      <Route path="mail/:view?/:thread?" element={<MailPage />} />
      <Route path="search" element={<SearchPage />} />
      <Route path="calendar/:view?/:date?" element={<CalendarPage />} />
      <Route path="contacts/:id?" element={<ContactsPage />} />
      <Route path="sms/:id?" element={<SmsPage />} />
      <Route path="settings/accounts" element={page(<AccountsPage />)} />
      <Route path="settings/labels" element={page(<LabelsPage />)} />
      <Route path="settings/rules" element={page(<RulesPage />)} />
      <Route path="settings/senders" element={page(<SendersPage />)} />
      <Route path="settings/notifications" element={page(<NotificationsPage />)} />
      <Route path="settings/general" element={page(<GeneralPage />)} />
      <Route path="settings/server" element={page(<ServerPage />)} />
      <Route path="settings/*" element={<Navigate to="/settings/accounts" replace />} />
      <Route path="write/:draft" element={<OldWrite />} />
      <Route path="*" element={<Navigate to="/mail/inbox" replace />} />
    </Routes>
  );
}
/** `/write/<draft>` opens the draft over the inbox. */
function OldWrite() {
  const id = useLocation().pathname.split("/").pop();
  return <Navigate to={`/mail/inbox?write=${id}`} replace />;
}

function NoAccounts() {
  const [add, setAdd] = useState(false);
  return (
    <>
      <EmptyState
        size="fill"
        icon={<Mail />}
        title="No mail account yet"
        description="Add Gmail or another account. Only you can see its mail."
        action={
          <Button onClick={() => setAdd(true)}>
            <Plus /> Add an account
          </Button>
        }
      />
      {add ? <AddAccount onClose={() => setAdd(false)} /> : null}
    </>
  );
}

function mailMenu(start: Overview, pathname: string, query: URLSearchParams, to: (path: string) => void): SidebarSectionData[] {
  const view = pathname.startsWith("/mail") ? pathname.split("/")[2] || "inbox" : "";
  const [account, label] = [query.get("account"), query.get("label")];
  const item = (v: string): SidebarItem => ({ id: `view ${v}`, label: VIEWS[v]!, icon: icons[v], active: view === v && !label, badge: v === "inbox" ? number(unreadMail(start, account ?? undefined)) : undefined, onSelect: () => to(mailPath({ view: v, account })) });
  const views = ["inbox", "starred", "snoozed", "sent"].map(item);
  views.push({ id: "drafts", label: "Drafts", icon: <FileText />, active: view === "drafts", onSelect: () => to("/mail/drafts") });
  views.push(...["archive", "all", "spam", "trash"].map(item));
  const out: SidebarSectionData[] = [{ id: "views", items: views }];
  if (start.accounts.length > 1)
    out.push({
      id: "accounts",
      label: "Accounts",
      items: [
        { id: "account all", label: "All accounts", icon: <Mails />, active: !!view && !account && view !== "drafts", onSelect: () => to(mailPath({ view: view === "drafts" || !view ? "inbox" : view, label })) },
        ...start.accounts.map((a) => ({
          id: `account ${a.id}`,
          label: a.name,
          media: <ColorDot color={a.color} />,
          badge: number(unreadMail(start, a.id)),
          active: account === a.id,
          onSelect: () => to(mailPath({ view: view === "drafts" || !view ? "inbox" : view, account: a.id, label })),
        })),
      ],
    });
  if (start.labels.length) out.push({ id: "labels", label: "Labels", items: tree(start.labels).map(({ label: l, depth }) => ({ id: `label ${l.id}`, label: l.name, depth, media: <ColorDot color={l.color} />, active: label === l.id, onSelect: () => to(mailPath({ view: "all", label: l.id, account })) })) });
  return out;
}

/** The calendars in the menu, and the dialogs for them. */
function useCalendarMenu(): [SidebarSectionData[], ReactNode] {
  const { host, start, me } = useEngage();
  const [add, setAdd] = useState(false);
  const [edit, setEdit] = useState<Mine>();
  const show = useQuickAction((c: Mine) => host.call("engage.calendar.view", { view: { ...(c.view ?? { calendar_id: c.calendar.id, user_id: me.user, color: null, reminders: [] }), shown: !c.shown } }), ["calendar"]);
  const items: SidebarItem[] = myCalendars(start.calendars, start.calendar_views, me.user).map((c) => ({
    id: `calendar ${c.calendar.id}`,
    label: c.calendar.name,
    media: <ColorDot color={c.shown ? c.color : "#a1a1aa"} />,
    description: c.shown ? undefined : "Hidden",
    meta: c.calendar.problem ? <TriangleAlert aria-label="Problem" /> : undefined,
    onSelect: () => show.run(c),
    actionsPinned: true,
    actions: (
      <IconButton size="sm" label={`Settings of ${c.calendar.name}`} onClick={() => setEdit(c)}>
        <Settings />
      </IconButton>
    ),
  }));
  return [
    [{ id: "calendars", label: "Calendars", actions: [{ label: "Add a calendar", icon: <Plus />, onClick: () => setAdd(true) }], actionsPinned: true, items, empty: "No calendars yet" }],
    <>
      {add ? <NewCalendar onClose={() => setAdd(false)} /> : null}
      {edit ? <EditCalendar of={edit} onClose={() => setEdit(undefined)} /> : null}
    </>,
  ];
}

function Help({ onClose }: { onClose: () => void }) {
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent scroll="body" size="lg">
        <DialogHeader>
          <DialogTitle>Keys</DialogTitle>
          <DialogDescription>They work while you are not typing.</DialogDescription>
        </DialogHeader>
        <Stack>
          {SHORTCUTS.map(([title, keys]) => (
            <Section key={title} title={title}>
              <Rows>
                {keys.map(([key, about]) => (
                  <Row key={key} title={about} actions={<Badge size="sm" font="mono">{key}</Badge>} />
                ))}
              </Rows>
            </Section>
          ))}
        </Stack>
      </DialogContent>
    </Dialog>
  );
}

/** `?mailto=mailto:asha@example.com`, as the browser opens such links. */
function Mailto({ onOpen }: { onOpen: (rest: string) => void }) {
  const { mailto } = useWrite();
  const { search } = useLocation();
  const link = new URLSearchParams(search).get("mailto");
  useEffect(() => {
    if (!link) return;
    onOpen("");
    // After the address has changed.
    const t = setTimeout(() => mailto(link), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each link
  }, [link]);
  return null;
}
