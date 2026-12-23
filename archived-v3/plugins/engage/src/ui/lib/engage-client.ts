import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

export type Provider = "twodb" | "gmail";
export interface Account {
  id: string;
  spaceId: string;
  provider: Provider;
  name: string;
  address: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}
export interface Folder {
  id: string;
  accountId: string;
  name: string;
  kind: "system" | "custom";
  createdAt: string;
}
export interface MessageSummary {
  id: string;
  accountId: string;
  folderId: string;
  sender: string;
  recipients: string;
  subject: string;
  date: string;
}
export interface Message extends MessageSummary {
  text: string;
}
export interface CalendarEvent {
  id: string;
  accountId: string;
  title: string;
  description: string;
  location: string;
  allDay: boolean;
  startAt: string | null;
  endAt: string | null;
  startDate: string | null;
  endDate: string | null;
}
export interface Contact {
  id: string;
  accountId: string;
  name: string;
  email: string;
  phone: string;
  company: string;
  notes: string;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}
export type SmsView = "inbox" | "otp" | "spam";
export interface Sms {
  id: string;
  sender: string;
  body: string;
  receivedAt: string;
  sim: string;
  otpCode: string | null;
  spam: boolean;
}
export type ContactDraft = Pick<Contact, "name" | "email" | "phone" | "company" | "notes" | "pinned">;

export function createEngageClient(host: ConsolePluginContext) {
  const call = <T>(method: string, payload: unknown = {}) => host.call<T>(method, payload);
  return {
    getGoogleSettings: () => call<{ clientId: string; redirectUrl: string; hasClientSecret: boolean; configured: boolean }>("settings.googleGet"),
    updateGoogleSettings: (input: { clientId: string; clientSecret: string; redirectUrl: string }) =>
      call<{ clientId: string; redirectUrl: string; hasClientSecret: boolean; configured: boolean }>("settings.googleUpdate", input),
    listAccounts: (spaceId?: string) => call<Account[]>("accounts.list", { spaceId }),
    createTwodb: (input: unknown) => call<Account>("accounts.createTwodb", input),
    startGoogle: (spaceId: string, name: string) => call<{ url: string; state: string }>("accounts.startGoogleOAuth", { spaceId, name }),
    completeGoogle: (state: string, callbackUrl: string) => call<Account>("accounts.completeGoogleOAuth", { state, callbackUrl }),
    disconnect: (accountId: string) => call<{ ok: boolean }>("accounts.disconnect", { accountId }),
    listFolders: (accountId: string) => call<Folder[]>("folders.list", { accountId }),
    createFolder: (accountId: string, name: string) => call<Folder>("folders.create", { accountId, name }),
    deleteFolder: (accountId: string, folderId: string) => call<{ ok: boolean }>("folders.delete", { accountId, folderId }),
    syncMail: (accountId: string) => call<{ imported: number; updated: number; syncedAt: string }>("mail.sync", { accountId }),
    listMessages: (accountId: string, folderId?: string) => call<MessageSummary[]>("messages.list", { accountId, folderId }),
    getMessage: (accountId: string, messageId: string) => call<Message>("messages.get", { accountId, messageId }),
    moveMessage: (accountId: string, messageId: string, folderId: string) => call("messages.moveLocal", { accountId, messageId, folderId }),
    syncCalendar: (accountId: string, from: string, to: string) => call("calendar.sync", { accountId, from, to }),
    listEvents: (accountId: string, from: string, to: string) => call<CalendarEvent[]>("events.list", { accountId, from, to }),
    listSms: (view: SmsView, q = "") => call<Sms[]>("sms.list", { view, q }),
    markSmsSpam: (smsId: string, spam: boolean) => call<Sms>("sms.markSpam", { smsId, spam }),
    deleteSms: (smsId: string) => call<{ ok: boolean }>("sms.delete", { smsId }),
    listContacts: (accountId: string, q = "") => call<Contact[]>("contacts.list", { accountId, q }),
    createContact: (accountId: string, input: ContactDraft) => call<Contact>("contacts.create", { accountId, ...input }),
    updateContact: (accountId: string, contactId: string, input: Partial<ContactDraft>) => call<Contact>("contacts.update", { accountId, contactId, ...input }),
    deleteContact: (accountId: string, contactId: string) => call("contacts.delete", { accountId, contactId }),
  };
}
export type EngageClient = ReturnType<typeof createEngageClient>;
export async function listSpaces(workspaceId: string): Promise<{ id: string; name: string }[]> {
  const response = await fetch(`/api/spaces?workspaceId=${encodeURIComponent(workspaceId)}`, { credentials: "include" });
  if (!response.ok) throw new Error("Unable to load Spaces");
  const body = (await response.json()) as { spaces?: { id: string; name: string }[] };
  return body.spaces ?? [];
}
