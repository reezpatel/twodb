import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

export interface Account {
  id: string;
  spaceId: string;
  name: string;
  address: string;
  createdAt: string;
}

export interface Message {
  id: string;
  accountId: string;
  folder: "inbox" | "sent";
  sender: string;
  recipient: string;
  subject: string;
  text: string;
  date: string;
  status: "received" | "sending" | "sent" | "unknown";
}

export interface ConnectionInput {
  username: string;
  password: string;
  imapHost: string;
  imapPort?: number;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
}

export interface CreateAccountInput {
  spaceId: string;
  name: string;
  address: string;
  connection: ConnectionInput;
}

export interface SendMessageInput {
  accountId: string;
  requestId: string;
  to: string;
  subject: string;
  text: string;
}

export function createTwoMailClient(host: ConsolePluginContext) {
  const call = <T>(method: string, payload: unknown = {}) => host.call<T>(method, payload);
  return {
    getSettings: () => call<{ allowedHosts: string[] }>("settings.get"),
    updateSettings: (allowedHosts: string[]) => call<{ allowedHosts: string[] }>("settings.update", { allowedHosts }),
    listAccounts: () => call<Account[]>("accounts.list"),
    createAccount: (input: CreateAccountInput) => call<Account>("accounts.create", input),
    syncAccount: (accountId: string) => call<{ imported: number }>("accounts.sync", { accountId }),
    listMessages: (accountId: string, folder: "inbox" | "sent") => call<Message[]>("messages.list", { accountId, folder }),
    sendMessage: (input: SendMessageInput) => call<Message>("messages.send", input),
  };
}

/** Space names are console-owned metadata, not plugin domain data. */
export async function listSpaces(workspaceId: string): Promise<{ id: string; name: string }[]> {
  const response = await fetch(`/api/spaces?workspaceId=${encodeURIComponent(workspaceId)}`, { credentials: "include" });
  if (!response.ok) throw new Error("Unable to load Spaces");
  const body = (await response.json()) as { spaces?: { id: string; name: string }[] };
  return body.spaces ?? [];
}
