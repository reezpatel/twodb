import { Archive, Bell, CalendarDays, Check, CloudOff, Contact, Inbox, Mail, MessageSquare, Pencil, Plus, RefreshCw, Search, Settings, Tag, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, Button, ButtonGroup, Chip, EmptyState, SidebarShell, Skeleton, Stack, Text } from "../../src";
import { open } from "../particle";
import { Toasts } from "../parts/toasts";
import type { LoadedProps, ScreenProps } from "./types";

export const root = "/engage";
export const writePath = `${root}/mail/inbox?write=new`;

export function areaOf(page: string) {
  if (page.includes("/calendar")) return "Calendar";
  if (page.includes("/contacts")) return "Contacts";
  if (page.includes("/sms")) return "Messages";
  if (page.includes("/settings")) return "Settings";
  if (page.includes("/search")) return "Search";
  return "Mail";
}

export function Shell({ page, state, children }: { page: string; state: string | null; children: ReactNode }) {
  const area = areaOf(page);
  const select = (id: string) => open(id);
  const main = [
    { id: `${root}/mail/inbox`, label: "Mail", icon: <Mail /> },
    { id: `${root}/calendar/week`, label: "Calendar", icon: <CalendarDays /> },
    { id: `${root}/contacts`, label: "Contacts", icon: <Contact /> },
    { id: `${root}/sms`, label: "Messages", icon: <MessageSquare /> },
  ];
  return <Toasts><SidebarShell
    sidebar={{
      title: "Engage", defaultWidth: 244,
      actions: [{ label: "Compose", icon: <Pencil />, onClick: () => open(writePath) }],
      toolbar: <ButtonGroup aria-label="Engage area" width="full" size="sm">{main.map((item) => <Button key={item.id} variant="secondary" active={item.label === area} aria-label={item.label} title={item.label} aria-pressed={item.label === area} onClick={() => select(item.id)}>{item.icon}<span className="sr-only">{item.label}</span></Button>)}</ButtonGroup>,
      activeId: page, onSelect: (item) => select(item.id),
      footerItems: [{ id: `${root}/search`, label: "Search everything", icon: <Search /> }, { id: `${root}/settings/accounts`, label: "Settings", icon: <Settings /> }],
    }}
    way={[{ label: "Engage", href: `#${root}/mail/inbox` }, { label: area }]}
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


