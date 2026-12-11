import * as React from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "../ui/button/button";
import { MailAccountForm, MailComposeForm, MailSettingsForm, type MailAccountFormValue, type MailComposeValue } from "./mail-forms";
import { MailLayout } from "./mail-layout";
import { MailMessageList, type MailMessageSummary } from "./mail-message-list";
import { MailMessageView } from "./mail-message-view";
import { MailSidebar } from "./mail-sidebar";

const meta = {
  title: "Blocks/Business/Mail",
  parameters: { layout: "fullscreen" },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const messages: MailMessageSummary[] = [
  { id: "1", subject: "Quarterly report", sender: "Ana <ana@example.com>", date: "2025-05-01T10:00:00Z", status: "received" },
  { id: "2", subject: "", sender: "noreply@example.com", date: "2025-05-02T08:30:00Z", status: "received" },
];

function Sidebar({ folder, setFolder }: { folder: "inbox" | "sent"; setFolder: (f: "inbox" | "sent") => void }) {
  return (
    <MailSidebar
      title="TwoMail"
      tagline="Your mail, in one place."
      accounts={[{ id: "a", name: "Work" }, { id: "b", name: "Personal" }]}
      accountId="a"
      onAccountChange={() => {}}
      folders={[{ id: "inbox", label: "Inbox" }, { id: "sent", label: "Sent / delivery status" }]}
      folder={folder}
      onFolderChange={setFolder}
      onConnect={() => {}}
      onSettings={() => {}}
    />
  );
}

export const Inbox: Story = {
  render: () => {
    const [folder, setFolder] = React.useState<"inbox" | "sent">("inbox");
    const [sel, setSel] = React.useState("1");
    const m = messages.find((x) => x.id === sel)!;
    return (
      <div className="h-[560px]">
        <MailLayout
          sidebar={<Sidebar folder={folder} setFolder={setFolder} />}
          title="Inbox"
          actions={<><Button variant="secondary">Sync inbox</Button><Button>Compose</Button></>}
        >
          <div className="grid gap-6 md:grid-cols-[1fr_1.5fr]">
            <MailMessageList messages={messages} selectedId={sel} onSelect={setSel} footer="Latest 100 stored messages shown." />
            <MailMessageView subject={m.subject} sender={m.sender} recipient="me@example.com" status={m.status} text={"Hello,\n\nPlease find the report attached."} />
          </div>
        </MailLayout>
      </div>
    );
  },
};

export const Empty: Story = {
  render: () => (
    <div className="h-[400px]">
      <MailLayout sidebar={<Sidebar folder="inbox" setFolder={() => {}} />} title="Inbox" notice="Inbox synced.">
        <MailMessageList messages={[]} onSelect={() => {}} emptyText="No messages. Connect an account and sync its inbox." />
      </MailLayout>
    </div>
  ),
};

export const Loading: Story = {
  render: () => (
    <div className="h-[300px]">
      <MailLayout sidebar={<Sidebar folder="inbox" setFolder={() => {}} />} title="Inbox" error="IMAP login failed.">
        <MailMessageList messages={[]} loading onSelect={() => {}} />
      </MailLayout>
    </div>
  ),
};

export const AccountForm: Story = {
  render: () => {
    const [v, setV] = React.useState<MailAccountFormValue>({ spaceId: "s1", name: "", address: "", username: "", password: "", imapHost: "", smtpHost: "", smtpSecure: true, smtpPort: 465 });
    return (
      <div className="p-6">
        <MailAccountForm value={v} onChange={setV} spaces={[{ id: "s1", name: "Personal" }]} onSubmit={() => {}} onClose={() => {}} />
      </div>
    );
  },
};

export const ComposeForm: Story = {
  render: () => {
    const [v, setV] = React.useState<MailComposeValue>({ to: "", subject: "", text: "" });
    return (
      <div className="p-6">
        <MailComposeForm value={v} onChange={setV} from="me@example.com" onSend={() => {}} onClose={() => {}} />
      </div>
    );
  },
};

export const SettingsForm: Story = {
  render: () => {
    const [v, setV] = React.useState("imap.example.com\nsmtp.example.com");
    return (
      <div className="p-6">
        <MailSettingsForm value={v} onChange={setV} onSubmit={() => {}} onClose={() => {}} />
      </div>
    );
  },
};
