import * as React from "react";
import { CalendarDays, ContactRound, Mail, MessageSquare, Pencil, Plus, Search, Settings } from "lucide-react";
import { Button } from "../design-elements/atoms/button/button";
import { IconButton } from "../ui/icon-button/icon-button";
import { EmptyState } from "../ui/empty-state/empty-state";
import { ACCOUNTS, CALENDARS, CONTACTS, EVENTS, MESSAGES, SMS_CONVERSATIONS, SMS_THREAD, THREADS } from "./engage-mock";
import { ENGAGE_NOW, MONTH_NAMES } from "./engage-format";
import { EngageShell, type EngageSection } from "./shell/engage-shell";
import { AccountSwitcher } from "./shell/account-switcher";
import { ThreadList } from "./mail/thread-list";
import { ThreadView } from "./mail/thread-view";
import { AgendaList } from "./calendar/agenda-list";
import { CalendarSources } from "./calendar/calendar-sources";
import { CalendarToolbar, type CalendarView } from "./calendar/calendar-toolbar";
import { EventSheet } from "./calendar/event-sheet";
import { MonthGrid } from "./calendar/month-grid";
import { TimeGrid } from "./calendar/time-grid";
import { ContactCard } from "./contacts/contact-card";
import { ContactIndex } from "./contacts/contact-index";
import { SmsInbox, type SmsView } from "./sms/sms-inbox";
import { SmsThread } from "./sms/sms-thread";
import { useEngageLayoutKind } from "./use-engage-layout";
import type { EngageEvent } from "./engage-types";

export const SECTIONS: EngageSection[] = [
  { id: "mail", label: "Mail", icon: <Mail />, badge: 23 },
  { id: "calendar", label: "Calendar", icon: <CalendarDays /> },
  { id: "messages", label: "Messages", icon: <MessageSquare />, badge: 3 },
  { id: "contacts", label: "Contacts", icon: <ContactRound /> },
  { id: "settings", label: "Settings", icon: <Settings /> },
];

const noop = () => {};

/** Mail screen assembled from parts, for layout review. */
export function MailScreen({ openThread }: { openThread?: string }) {
  const [account, setAccount] = React.useState<string | undefined>(undefined);
  const [selected, setSelected] = React.useState<string | undefined>(openThread);
  const kind = useEngageLayoutKind();
  const threads = THREADS.filter((t) => !account || t.accountId === account);
  const thread = THREADS.find((t) => t.id === selected);
  return (
    <EngageShell
      layout="auto"
      sections={SECTIONS}
      activeSection="mail"
      onSection={noop}
      title={account ? ACCOUNTS.find((a) => a.id === account)?.label : "All inboxes"}
      subtitle={`${threads.filter((t) => t.unread).length} unread`}
      headerActions={<><IconButton label="Search"><Search /></IconButton></>}
      sidebar={<AccountSwitcher accounts={ACCOUNTS} selectedId={account} onSelect={setAccount} />}
      rail={<AccountSwitcher accounts={ACCOUNTS} selectedId={account} onSelect={setAccount} layout="rail" />}
      list={<ThreadList threads={threads} accounts={ACCOUNTS} showAccount={!account} selectedId={selected} onSelect={setSelected} />}
      detail={thread ? <ThreadView thread={thread} messages={MESSAGES} invite={thread.id === "t2" ? { event: EVENTS[4]!, response: "needs-action", conflictWith: "Hub sync load test" } : undefined} /> : undefined}
      detailOpen={Boolean(thread)}
      detailTitle={thread?.subject}
      onCloseDetail={() => setSelected(undefined)}
      detailEmpty={<EmptyState icon={<Mail />} title="Select a conversation" description="Pick something from the list to read it here." />}
      fab={kind === "phone" ? <Button size="iconLg" aria-label="Compose" className="rounded-full shadow-lg"><Pencil /></Button> : <Button><Plus />Compose</Button>}
    />
  );
}

export function CalendarScreen({ view: initial = "month" }: { view?: CalendarView }) {
  const kind = useEngageLayoutKind();
  const [view, setView] = React.useState<CalendarView>(kind === "phone" && initial === "month" ? "agenda" : initial);
  const [selected, setSelected] = React.useState<string | undefined>(undefined);
  const [cals, setCals] = React.useState(CALENDARS);
  const event: EngageEvent | undefined = EVENTS.find((e) => e.id === selected);
  const body =
    view === "month" ? <MonthGrid year={ENGAGE_NOW.getFullYear()} month={ENGAGE_NOW.getMonth()} events={EVENTS} calendars={cals} density={kind === "phone" ? "dots" : "pills"} selectedDate="2025-05-03" onSelectEvent={setSelected} />
    : view === "agenda" ? <AgendaList events={EVENTS} calendars={cals} selectedId={selected} onSelect={setSelected} />
    : <TimeGrid date="2025-05-03" mode={view === "day" ? "day" : "week"} events={EVENTS} calendars={cals} onSelectEvent={setSelected} />;
  return (
    <div className="relative h-full">
      <EngageShell
        layout="auto"
        sections={SECTIONS}
        activeSection="calendar"
        onSection={noop}
        title={`${MONTH_NAMES[ENGAGE_NOW.getMonth()]} ${ENGAGE_NOW.getFullYear()}`}
        subtitle="3 calendars visible"
        sidebar={<CalendarSources calendars={cals} accounts={ACCOUNTS} onToggle={(id, v) => setCals(cals.map((c) => (c.id === id ? { ...c, visible: v } : c)))} />}
        toolbar={<CalendarToolbar label="" view={view} views={kind === "phone" ? ["agenda", "month", "day"] : undefined} onView={setView} onCreate={kind === "phone" ? undefined : noop} />}
        listSize="wide"
        list={body}
        detail={event ? <EventSheet mode="view" presentation="panel" event={event} calendars={cals} onClose={() => setSelected(undefined)} /> : undefined}
        detailOpen={Boolean(event)}
        detailTitle={event?.title}
        onCloseDetail={() => setSelected(undefined)}
        detailEmpty={<EmptyState icon={<CalendarDays />} title="No event selected" description="Select an event to see its details." />}
        fab={kind === "phone" ? <Button size="iconLg" aria-label="New event" className="rounded-full shadow-lg"><Plus /></Button> : undefined}
      />
    </div>
  );
}

export function ContactsScreen() {
  const [selected, setSelected] = React.useState<string | undefined>(undefined);
  const contact = CONTACTS.find((c) => c.id === selected);
  return (
    <EngageShell
      layout="auto"
      sections={SECTIONS}
      activeSection="contacts"
      onSection={noop}
      title="Contacts"
      subtitle={`${CONTACTS.length} people`}
      list={<ContactIndex contacts={CONTACTS} selectedId={selected} onSelect={setSelected} />}
      detail={contact ? <ContactCard contact={contact} /> : undefined}
      detailOpen={Boolean(contact)}
      detailTitle={contact?.name}
      onCloseDetail={() => setSelected(undefined)}
      detailEmpty={<EmptyState icon={<ContactRound />} title="Select a contact" />}
    />
  );
}

export function MessagesScreen() {
  const [view, setView] = React.useState<SmsView>("inbox");
  const [selected, setSelected] = React.useState<string | undefined>(undefined);
  const conversation = SMS_CONVERSATIONS.find((c) => c.id === selected);
  return (
    <EngageShell
      layout="auto"
      sections={SECTIONS}
      activeSection="messages"
      onSection={noop}
      title="Messages"
      subtitle="From this phone"
      list={<SmsInbox conversations={SMS_CONVERSATIONS} view={view} onView={setView} selectedId={selected} onSelect={setSelected} />}
      detail={conversation ? <SmsThread conversation={conversation} messages={SMS_THREAD} /> : undefined}
      detailOpen={Boolean(conversation)}
      detailTitle={conversation?.sender}
      onCloseDetail={() => setSelected(undefined)}
      detailEmpty={<EmptyState icon={<MessageSquare />} title="Select a sender" />}
    />
  );
}

