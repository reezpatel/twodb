/** Data shapes for the Engage design set. Presentational only — mirrors the planned synced DB columns. */
export type EngageTone = "neutral" | "ion" | "tritium" | "transmute" | "materials";
export type EngageLayoutKind = "phone" | "tablet" | "desktop";
export type ProviderKind = "gmail" | "imap" | "proton";
export type SyncState = "synced" | "syncing" | "error" | "paused" | "offline";
export type ShareRole = "owner" | "manage" | "send" | "read";

export interface EngageAccount {
  id: string;
  label: string;
  address: string;
  provider: ProviderKind;
  tone: EngageTone;
  sync: SyncState;
  /** ISO time of the last successful sync. */
  lastSyncAt?: string;
  unread?: number;
  role: ShareRole;
  sharedWith?: EngageMember[];
  error?: string;
}

export interface EngageMember {
  id: string;
  name: string;
  email: string;
  role: ShareRole;
}

export interface MailAddress {
  name?: string;
  address: string;
}

export interface MailAttachment {
  id: string;
  name: string;
  /** Bytes. */
  size: number;
  mime: string;
}

export type OutboxState = "queued" | "sending" | "sent" | "failed";

export interface MailThread {
  id: string;
  accountId: string;
  subject: string;
  snippet: string;
  participants: MailAddress[];
  at: string;
  unread: boolean;
  starred: boolean;
  attachments: number;
  messageCount: number;
  labels?: string[];
  /** Present while a reply from this thread is in the outbox. */
  outbox?: OutboxState;
}

export interface MailMessage {
  id: string;
  from: MailAddress;
  to: MailAddress[];
  cc?: MailAddress[];
  at: string;
  body: string;
  attachments: MailAttachment[];
}

export interface OutboxItem {
  id: string;
  accountId: string;
  subject: string;
  to: MailAddress[];
  state: OutboxState;
  attempts: number;
  at: string;
  error?: string;
}

export interface EngageCalendar {
  id: string;
  name: string;
  tone: EngageTone;
  visible: boolean;
  /** Owned by Engage (fully editable, not synced to a provider). */
  owned: boolean;
  accountId?: string;
}

export type InviteResponse = "needs-action" | "accepted" | "tentative" | "declined";

export interface EngageEvent {
  id: string;
  calendarId: string;
  title: string;
  /** ISO local date-time (YYYY-MM-DDTHH:mm) or date (YYYY-MM-DD) when `allDay`. */
  start: string;
  end: string;
  allDay: boolean;
  location?: string;
  description?: string;
  attendees?: { name: string; address: string; response: InviteResponse }[];
  organizer?: string;
  /** Present when the event came from an iMIP email invitation. */
  invite?: { response: InviteResponse; fromThreadId?: string };
}

export interface EngageContact {
  id: string;
  name: string;
  emails: string[];
  phones: string[];
  org?: string;
  title?: string;
  notes?: string;
  tone: EngageTone;
  /** Source account label, or undefined when owned by Engage. */
  source?: string;
  starred?: boolean;
}

export interface ContactDuplicate {
  id: string;
  reason: string;
  contacts: EngageContact[];
}

export interface SmsConversation {
  id: string;
  sender: string;
  preview: string;
  at: string;
  unread: number;
  otp?: string;
  spam: boolean;
  sim?: string;
}

export interface SmsMessage {
  id: string;
  body: string;
  at: string;
  otp?: string;
}
