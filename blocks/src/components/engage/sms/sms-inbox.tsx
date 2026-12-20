import { MessageSquare } from "lucide-react";
import { SegmentedControl } from "../../ui/segmented-control/segmented-control";
import { EmptyStateBlock } from "../../design-elements/compounds/empty-state/empty-state";
import type { SmsConversation } from "../engage-types";
import { SmsRow } from "./sms-row";

export type SmsView = "inbox" | "otp" | "spam";

export interface SmsInboxProps {
  conversations: SmsConversation[];
  view: SmsView;
  onView: (v: SmsView) => void;
  selectedId?: string;
  onSelect?: (id: string) => void;
  onCopyOtp?: (code: string) => void;
}

/** Messages (SMS) list with Inbox / Codes / Spam views. */
export function SmsInbox({ conversations, view, onView, selectedId, onSelect, onCopyOtp }: SmsInboxProps) {
  const shown = conversations.filter((c) => (view === "spam" ? c.spam : view === "otp" ? !c.spam && c.otp : !c.spam));
  return (
    <div data-slot="sms-inbox">
      <div className="border-b border-outline p-3">
        <SegmentedControl aria-label="Message view" value={view} onChange={onView} options={[{ value: "inbox", label: "Inbox" }, { value: "otp", label: "Codes" }, { value: "spam", label: "Spam" }]} className="w-full [&>button]:flex-1" />
      </div>
      {shown.length ? shown.map((c) => <SmsRow key={c.id} conversation={c} selected={selectedId === c.id} onSelect={onSelect} onCopyOtp={onCopyOtp} />) : <EmptyStateBlock icon={<MessageSquare />} title={view === "spam" ? "No spam" : view === "otp" ? "No codes yet" : "No messages"} description="Messages from this phone arrive here once the Engage app syncs them." />}
    </div>
  );
}
