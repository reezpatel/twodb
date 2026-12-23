import { Field, Select, Sidebar, type SidebarSectionData } from "@twodb/blocks";
import { CalendarDays, ContactRound, KeyRound, Mail, MessageSquare, ShieldAlert, Settings } from "lucide-react";
import type { Account, Folder, SmsView } from "../lib/engage-client";
import type { EngageTab } from "../hooks/useEngage";

export function EngageSidebar(props: {
  spaces: { id: string; name: string }[];
  spaceId: string;
  onSpace: (id: string) => void;
  accounts: Account[];
  accountId: string;
  onAccount: (id: string) => void;
  tab: EngageTab;
  onTab: (tab: EngageTab) => void;
  folders: Folder[];
  folderId: string;
  onFolder: (id: string) => void;
  smsView: SmsView;
  onSmsView: (view: SmsView) => void;
  settings: boolean;
  onSettings: () => void;
  loading: boolean;
}) {
  const eligible = props.tab === "calendar" ? props.accounts.filter((account) => account.provider === "gmail") : props.accounts;
  const sections: SidebarSectionData[] =
    props.tab === "messages"
      ? [
          {
            id: "messages",
            label: "Text messages",
            items: [
              { id: "inbox", label: "Inbox", icon: <MessageSquare />, active: props.smsView === "inbox", onSelect: () => props.onSmsView("inbox") },
              { id: "otp", label: "Codes", icon: <KeyRound />, active: props.smsView === "otp", onSelect: () => props.onSmsView("otp") },
              { id: "spam", label: "Spam", icon: <ShieldAlert />, active: props.smsView === "spam", onSelect: () => props.onSmsView("spam") },
            ],
          },
        ]
      : props.tab === "mail"
      ? eligible.map((account) => ({
          id: account.id,
          label: account.name,
          collapsible: true,
          defaultExpanded: true,
          items:
            props.accountId === account.id
              ? props.folders.map((folder) => ({
                  id: folder.id,
                  label: folder.name,
                  icon: <Mail />,
                  active: props.folderId === folder.id,
                  onSelect: () => {
                    props.onAccount(account.id);
                    props.onFolder(folder.id);
                  },
                }))
              : [{ id: `account-${account.id}`, label: "Show folders", icon: <Mail />, onSelect: () => props.onAccount(account.id) }],
        }))
      : [
          {
            id: "accounts",
            label: "Accounts",
            items: eligible.map((account) => ({
              id: account.id,
              label: account.name,
              description: account.address,
              icon: props.tab === "calendar" ? <CalendarDays /> : <ContactRound />,
              active: props.accountId === account.id,
              onSelect: () => props.onAccount(account.id),
            })),
          },
        ];
  return (
    <Sidebar
      title="Engage"
      toolbar={
        props.spaces.length > 1 ? (
          <Field label="Space">
            <Select
              aria-label="Space"
              value={props.spaceId}
              onValueChange={props.onSpace}
              options={props.spaces.map((space) => ({ value: space.id, label: space.name }))}
            />
          </Field>
        ) : undefined
      }
      tabs={[
        { value: "mail", label: "Mail", icon: <Mail /> },
        { value: "calendar", label: "Calendar", icon: <CalendarDays /> },
        { value: "contacts", label: "Contacts", icon: <ContactRound /> },
        { value: "messages", label: "Messages", icon: <MessageSquare /> },
      ]}
      activeTab={props.tab}
      onTabChange={(value) => props.onTab(value as EngageTab)}
      iconOnlyTabs
      sections={sections}
      activeId={props.settings ? "settings" : props.tab === "messages" ? props.smsView : props.tab === "mail" ? props.folderId : props.accountId}
      loading={props.loading}
      empty={props.tab === "calendar" ? "Connect a Gmail account to see calendars" : "Connect an account in Settings"}
      footerItems={[{ id: "settings", label: "Settings", icon: <Settings />, active: props.settings, onSelect: props.onSettings }]}
    />
  );
}
