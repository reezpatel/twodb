import { SearchX } from "lucide-react";
import { Button, EmptyState } from "../../src";
import { open, type Particle } from "../particle";
import { useToast } from "../parts/toasts";
import { CalendarPage } from "./Calendar";
import { ContactsPage } from "./Contacts";
import { Dialogs } from "./Dialogs";
import { EventDetails } from "./EventDetails";
import { MailPage } from "./Mail";
import { SearchPage } from "./Search";
import { SettingsPage } from "./Settings";
import { root, Shell } from "./Shell";
import { SmsPage } from "./Sms";
import type { ScreenProps } from "./types";
import { Writer } from "./Write";

function View({ path }: { path: string }) {
  const [page = `${root}/mail/inbox`, search = ""] = path.split("?");
  const query = new URLSearchParams(search);
  const state = query.get("state");
  const dialog = query.get("dialog");
  const toast = useToast();
  const go = (next: string) => open(next);
  const setQuery = (values: Record<string, string | null>) => {
    const q = new URLSearchParams(query);
    Object.entries(values).forEach(([key, value]) => value === null ? q.delete(key) : q.set(key, value));
    open(`${page}${q.size ? `?${q}` : ""}`);
  };
  const openDialog = (next: string | null) => setQuery({ dialog: next });
  const props: ScreenProps = { page, query, state, dialog, go, setQuery, openDialog, toast };
  let content;
  if (page.startsWith(`${root}/mail/`)) content = <MailPage {...props} />;
  else if (page.startsWith(`${root}/calendar`)) content = <CalendarPage {...props} />;
  else if (page.startsWith(`${root}/contacts`)) content = <ContactsPage {...props} />;
  else if (page.startsWith(`${root}/sms`)) content = <SmsPage {...props} />;
  else if (page === `${root}/search`) content = <SearchPage {...props} />;
  else if (page.startsWith(`${root}/settings`)) content = <SettingsPage {...props} />;
  else content = <EmptyState size="fill" icon={<SearchX />} title="This Engage screen does not exist" description="Choose a real screen from the particle selector." action={<Button onClick={() => go(`${root}/mail/inbox`)}>Back to Inbox</Button>} />;
  return <Shell page={page} query={query} state={state}><div className="relative flex min-h-0 min-w-0 flex-1 flex-col">{content}{query.get("write") ? <Writer {...props} /> : null}<EventDetails {...props} /><Dialogs {...props} /></div></Shell>;
}

const group = (name: string, screens: [path: string, label: string][]) => screens.map(([path, label]) => ({ path: `${root}${path}`, label, group: name }));
const thread = "/mail/inbox/launch";

export const engage: Particle = {
  id: "engage", name: "Engage", View,
  screens: [
    ...group("Mail", [
      ["/mail/inbox", "Inbox · conversation list"],
      [thread, "Inbox · open conversation"],
      ["/mail/inbox?unread=1", "Unread conversations only"],
      ["/mail/inbox?account=work", "North Studio account"],
      ["/mail/inbox?label=Product", "Product label"],
      ["/mail/inbox?select=launch,design,invoice", "Select and act on several"],
      ["/mail/starred", "Starred conversations"],
      ["/mail/snoozed", "Snoozed conversations"],
      ["/mail/sent", "Sent mail"],
      ["/mail/archive", "Archive"],
      ["/mail/all", "All mail"],
      ["/mail/spam", "Spam"],
      ["/mail/trash", "Trash"],
      ["/mail/inbox?state=empty", "Empty inbox"],
      ["/mail/inbox?state=first-run", "First run · no account"],
      ["/mail/inbox?state=loading", "Loading conversations"],
      ["/mail/inbox?state=error", "Could not load mail"],
      ["/mail/inbox?state=offline", "Offline with local changes"],
      ["/mail/inbox?state=sign-in", "Google sign-in expires soon"],
      [`${thread}?dialog=snooze`, "Snooze a conversation"],
      [`${thread}?dialog=thread-label`, "Apply labels"],
      [`${thread}?dialog=trash`, "Move conversation to trash"],
    ]),
    ...group("Write & drafts", [
      ["/mail/drafts", "Draft list"],
      ["/mail/drafts?state=empty", "No unfinished drafts"],
      [`${thread}?write=reply`, "Reply · saved draft"],
      ["/mail/inbox?write=new", "New message"],
      ["/mail/inbox?write=forward", "Forward a conversation"],
      ["/mail/inbox?write=draft-with-files", "Composer with attachments"],
      [`${thread}?write=reply&state=upload`, "Attachment uploading"],
      [`${thread}?write=reply&state=upload-error`, "Attachment upload failed"],
      [`${thread}?write=reply&state=save-error`, "Draft could not be saved"],
      [`${thread}?write=reply&dialog=send-later`, "Schedule sending"],
      ["/mail/inbox?write=new&dialog=delete-draft", "Delete a draft"],
    ]),
    ...group("Calendar", [
      ["/calendar/week", "Week · timed and all-day events"],
      ["/calendar/day", "Day · schedule"],
      ["/calendar/month", "Month · overview"],
      ["/calendar/list", "Agenda · upcoming events"],
      ["/calendar/week?event=launch-call", "Event details and guests"],
      ["/calendar/week?dialog=event", "New event"],
      ["/calendar/week?event=launch-call&dialog=edit-event", "Edit event"],
      ["/calendar/week?event=launch-call&dialog=delete-event", "Delete event"],
      ["/calendar/week?dialog=calendar", "Add an ICS calendar"],
      ["/calendar/week?state=empty", "Nothing planned"],
      ["/calendar/week?state=loading", "Loading calendar"],
      ["/calendar/week?state=error", "Could not load events"],
      ["/calendar/week?state=offline", "Calendar offline"],
    ]),
    ...group("Contacts", [
      ["/contacts", "All contacts"],
      ["/contacts/maya", "Contact details and recent conversations"],
      ["/contacts?group=starred", "Favourites"],
      ["/contacts?group=Work", "Work group"],
      ["/contacts/jonas", "Contact synced from phone"],
      ["/contacts?select=maya,theo", "Select contacts to merge"],
      ["/contacts?dialog=contact", "New contact"],
      ["/contacts/maya?dialog=contact", "Edit contact"],
      ["/contacts?dialog=group", "New group"],
      ["/contacts?select=maya,theo&dialog=merge", "Merge contacts"],
      ["/contacts/maya?dialog=delete-contact", "Delete contact"],
      ["/contacts?state=empty", "No contacts yet"],
      ["/contacts?state=loading", "Loading contacts"],
      ["/contacts?state=error", "Could not load contacts"],
    ]),
    ...group("Messages", [
      ["/sms", "SMS inbox · two SIMs"],
      ["/sms/elena", "Conversation · phone online"],
      ["/sms?view=codes", "Verification codes"],
      ["/sms?view=archive", "Archived messages"],
      ["/sms?new=1", "New SMS"],
      ["/sms/elena?dialog=sim", "Choose SIM for sending"],
      ["/sms?state=empty", "No messages yet"],
      ["/sms?state=loading", "Loading messages"],
      ["/sms?state=error", "Could not load messages"],
      ["/sms/elena?state=offline", "Phone offline"],
    ]),
    ...group("Search", [
      ["/search", "Search everything · query help"],
      ["/search?q=launch", "Mail results"],
      ["/search?q=launch&in=events", "Event results"],
      ["/search?q=maya&in=contacts", "Contact results"],
      ["/search?q=station&in=sms", "SMS results"],
      ["/search?q=nothing&state=empty", "Nothing found"],
      ["/search?q=launch&state=loading", "Searching"],
      ["/search?q=launch&state=error", "Search failed"],
    ]),
    ...group("Settings", [
      ["/settings/accounts", "Accounts and connected services"],
      ["/settings/accounts?state=sign-in", "Account needs sign-in"],
      ["/settings/accounts?state=importing", "Importing old mail"],
      ["/settings/accounts?dialog=account", "Connect Gmail or IMAP"],
      ["/settings/accounts?dialog=identity", "Edit sending identity"],
      ["/settings/accounts?dialog=remove-account", "Remove an account"],
      ["/settings/accounts?state=empty", "No accounts yet"],
      ["/settings/labels", "Labels"],
      ["/settings/labels?dialog=label", "New label"],
      ["/settings/labels?dialog=delete-label", "Delete a label"],
      ["/settings/labels?state=empty", "No labels yet"],
      ["/settings/rules", "Automatic rules"],
      ["/settings/rules?dialog=rule", "New rule"],
      ["/settings/rules?dialog=run-rule", "Run rule on old mail"],
      ["/settings/rules?dialog=delete-rule", "Delete a rule"],
      ["/settings/senders", "Blocked senders"],
      ["/settings/notifications", "Notification preferences"],
      ["/settings/general", "General preferences"],
      ["/settings/general?state=save-error", "Setting could not be saved"],
    ]),
    ...group("Help", [["/mail/inbox?dialog=shortcuts", "Keyboard shortcuts"], ["/mail/missing", "Unknown route"]]),
  ],
};

