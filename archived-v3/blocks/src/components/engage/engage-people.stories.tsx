import * as React from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { CONTACTS, DUPLICATES, SMS_CONVERSATIONS, SMS_THREAD } from "./engage-mock";
import { ContactCard } from "./contacts/contact-card";
import { ContactForm } from "./contacts/contact-form";
import { ContactIndex } from "./contacts/contact-index";
import { DuplicateMerge } from "./contacts/duplicate-merge";
import { SmsInbox, type SmsView } from "./sms/sms-inbox";
import { SmsThread } from "./sms/sms-thread";
import type { EngageContact } from "./engage-types";

const meta = { title: "Engage/Contacts & Messages", parameters: { layout: "padded" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
const box = "mx-auto max-w-md overflow-hidden rounded-[10px] border border-outline bg-paper";

export const ContactList: Story = { render: () => <div className={box}><ContactIndex contacts={CONTACTS} selectedId="p2" /></div> };
export const ContactListEmpty: Story = { render: () => <div className={box}><ContactIndex contacts={[]} /></div> };
export const ContactDetail: Story = { render: () => <div className={box}><ContactCard contact={CONTACTS[1]!} /></div> };
export const ContactDetailOwned: Story = { render: () => <div className={box}><ContactCard contact={{ ...CONTACTS[4]!, notes: undefined }} /></div> };
export const ContactEdit: Story = { render: () => { const [c, setC] = React.useState<EngageContact>(CONTACTS[1]!); return <div className={box}><ContactForm value={c} onChange={setC} /></div>; } };
export const ContactNew: Story = { render: () => { const [c, setC] = React.useState<EngageContact>({ id: "", name: "", emails: [""], phones: [""], tone: "neutral" }); return <div className={box}><ContactForm isNew value={c} onChange={setC} /></div>; } };
export const Duplicates: Story = { render: () => <div className={box}><DuplicateMerge duplicates={DUPLICATES} /></div> };
export const DuplicatesNone: Story = { render: () => <div className={box}><DuplicateMerge duplicates={[]} /></div> };

function Inbox({ initial }: { initial: SmsView }) { const [v, setV] = React.useState<SmsView>(initial); return <div className={box}><SmsInbox conversations={SMS_CONVERSATIONS} view={v} onView={setV} selectedId="s2" /></div>; }
export const SmsInboxView: Story = { render: () => <Inbox initial="inbox" /> };
export const SmsCodes: Story = { render: () => <Inbox initial="otp" /> };
export const SmsSpam: Story = { render: () => <Inbox initial="spam" /> };
export const SmsEmpty: Story = { render: () => <div className={box}><SmsInbox conversations={[]} view="inbox" onView={() => {}} /></div> };
export const SmsConversation: Story = { render: () => <div className={box}><SmsThread conversation={SMS_CONVERSATIONS[1]!} messages={SMS_THREAD} /></div> };
export const SmsConversationOtp: Story = { render: () => <div className={box}><SmsThread conversation={SMS_CONVERSATIONS[0]!} messages={[{ id: "o", body: SMS_CONVERSATIONS[0]!.preview, at: SMS_CONVERSATIONS[0]!.at, otp: "482913" }]} /></div> };
export const SmsSpamConversation: Story = { render: () => <div className={box}><SmsThread conversation={SMS_CONVERSATIONS[4]!} messages={[{ id: "s", body: SMS_CONVERSATIONS[4]!.preview, at: SMS_CONVERSATIONS[4]!.at }]} /></div> };
