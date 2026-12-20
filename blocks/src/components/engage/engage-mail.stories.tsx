import * as React from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ACCOUNTS, EVENTS, MESSAGES, OUTBOX, THREADS } from "./engage-mock";
import { AttachmentChip } from "./mail/attachment-chip";
import { ComposeSheet, type ComposeValue } from "./mail/compose-sheet";
import { InviteCard } from "./mail/invite-card";
import { MailSearch } from "./mail/mail-search";
import { MessageCard } from "./mail/message-card";
import { OutboxList } from "./mail/outbox-list";
import { ThreadList } from "./mail/thread-list";
import { ThreadRow } from "./mail/thread-row";
import { ThreadView } from "./mail/thread-view";
import { AccountSwitcher } from "./shell/account-switcher";
import { SyncBadge } from "./shell/sync-badge";
import { DeviceFrame } from "./device-frame";
import { Avatar } from "../ui/avatar/avatar";

const meta = { title: "Engage/Mail", parameters: { layout: "padded" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const box = "mx-auto max-w-md overflow-hidden rounded-[10px] border border-outline bg-paper";

export const Threads: Story = { render: () => <div className={box}><ThreadList threads={THREADS} accounts={ACCOUNTS} showAccount selectedId="t1" /></div> };
export const ThreadsCompact: Story = { render: () => <div className={box}><ThreadList density="compact" threads={THREADS} accounts={ACCOUNTS} /></div> };
export const ThreadsLoading: Story = { render: () => <div className={box}><ThreadList threads={[]} accounts={ACCOUNTS} state="loading" /></div> };
export const ThreadsEmpty: Story = { render: () => <div className={box}><ThreadList threads={[]} accounts={ACCOUNTS} /></div> };
export const ThreadsOffline: Story = { render: () => <div className={box}><ThreadList threads={THREADS.slice(0, 3)} accounts={ACCOUNTS} state="offline" /></div> };
export const ThreadsError: Story = { render: () => <div className={box}><ThreadList threads={[]} accounts={ACCOUNTS} state="error" /></div> };
export const RowStates: Story = {
  render: () => (
    <div className={box}>
      {THREADS.filter((t) => t.unread || t.outbox).map((t) => <ThreadRow key={t.id} thread={t} account={ACCOUNTS.find((a) => a.id === t.accountId)} />)}
      <ThreadRow thread={THREADS[4]!} />
    </div>
  ),
};
export const Message: Story = { render: () => <div className={box}><MessageCard message={MESSAGES[2]!} /><MessageCard message={MESSAGES[0]!} collapsed /></div> };
export const Attachments: Story = { render: () => <div className="grid max-w-md gap-2"><AttachmentChip attachment={MESSAGES[2]!.attachments[0]!} /><AttachmentChip size="sm" width="full" attachment={MESSAGES[1]!.attachments[0]!} /></div> };
export const Conversation: Story = { render: () => <DeviceFrame device="phone"><ThreadView thread={THREADS[0]!} messages={MESSAGES} /></DeviceFrame> };
export const InvitePending: Story = { render: () => <div className="max-w-md"><InviteCard event={EVENTS[4]!} response="needs-action" conflictWith="Hub sync load test" /></div> };
export const InviteAccepted: Story = { render: () => <div className="max-w-md"><InviteCard event={EVENTS[4]!} response="accepted" /></div> };

function ComposeDemo({ presentation, device, showCc }: { presentation: "screen" | "window" | "dialog"; device: "phone" | "tablet" | "desktop"; showCc?: boolean }) {
  const [v, setV] = React.useState<ComposeValue>({ accountId: "a1", to: "ravi@twodb.io", cc: "", subject: "Notes from the design sync", body: "Hi Ravi,\n\nSummary of what we agreed on:\n- ", attachments: [MESSAGES[1]!.attachments[0]!] });
  return <DeviceFrame device={device}><div className={presentation === "window" ? "flex h-full items-end justify-end bg-stone/60" : "h-full"}><ComposeSheet presentation={presentation} accounts={ACCOUNTS} value={v} onChange={setV} showCc={showCc} draftSavedLabel="Draft saved" /></div></DeviceFrame>;
}
export const ComposePhone: Story = { render: () => <ComposeDemo presentation="screen" device="phone" /> };
export const ComposeDesktopWindow: Story = { render: () => <ComposeDemo presentation="window" device="desktop" showCc /> };
export const ComposeTabletDialog: Story = { render: () => <ComposeDemo presentation="dialog" device="tablet" showCc /> };
export const ComposeSending: Story = { render: () => { const v: ComposeValue = { accountId: "a4", to: "dev@acme.co", cc: "", subject: "Re: Cannot connect my Proton account", body: "Glad it works.", attachments: [] }; return <DeviceFrame device="phone"><ComposeSheet accounts={ACCOUNTS} value={v} onChange={() => {}} sending error="Offline — your message is saved and will send when you reconnect." /></DeviceFrame>; } };
export const Outbox: Story = { render: () => <div className={box}><OutboxList items={OUTBOX} accounts={ACCOUNTS} /></div> };
export const OutboxEmpty: Story = { render: () => <div className={box}><OutboxList items={[]} accounts={ACCOUNTS} /></div> };
export const Search: Story = { render: () => { const [q, setQ] = React.useState(""); const [f, setF] = React.useState({ unread: false, attachments: true, starred: false }); return <div className={box}><MailSearch query={q} onQueryChange={setQ} filters={f} onFilters={setF} recent={["from:ravi invoice", "flight", "has:attachment roadmap"]} /></div>; } };
export const SearchResults: Story = { render: () => <div className={box}><MailSearch query="invoice" onQueryChange={() => {}} filters={{ unread: false, attachments: false, starred: false }} onFilters={() => {}} recent={[]} /><ThreadList threads={[THREADS[4]!]} accounts={ACCOUNTS} showAccount /></div> };
export const Accounts: Story = { render: () => <div className="flex gap-8"><div className="w-60"><AccountSwitcher accounts={ACCOUNTS} selectedId="a2" onSelect={() => {}} /></div><AccountSwitcher accounts={ACCOUNTS} selectedId={undefined} onSelect={() => {}} layout="rail" /></div> };
export const Primitives: Story = {
  render: () => (
    <div className="flex flex-col gap-4">
      <div className="flex items-end gap-3">{(["xs", "sm", "md", "lg", "xl"] as const).map((s) => <Avatar key={s} name="Asha Verma" size={s} status="online" />)}</div>
      <div className="flex gap-3">{(["neutral", "ion", "tritium", "transmute", "materials"] as const).map((t) => <Avatar key={t} name={t} tone={t} />)}<Avatar name="Square" shape="square" /></div>
      <div className="flex flex-wrap gap-2">{(["synced", "syncing", "error", "paused", "offline"] as const).map((s) => <SyncBadge key={s} state={s} />)}</div>
    </div>
  ),
};
