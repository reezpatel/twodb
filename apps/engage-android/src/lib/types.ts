export interface Session {
  base: string;
  apiKey: string;
  workspaceId: string;
  workspaceName: string;
  userName: string;
}

export type SmsView = "inbox" | "otp" | "spam";

/** A text message stored on the server (`GET /apps/engage/sms`). */
export interface Sms {
  id: string;
  sender: string;
  body: string;
  receivedAt: string;
  sim: string;
  otpCode: string | null;
  spam: boolean;
}

/** A message captured on this phone that has not reached the server yet. */
export interface QueuedSms {
  id: string;
  localId: number;
  sender: string;
  body: string;
  receivedAt: string;
  sim: string;
  status: "pending" | "failed";
  error: string | null;
}

export interface SmsStatus {
  receiveSms: boolean;
  notifications: boolean;
  batteryUnrestricted: boolean;
  pending: number;
  failed: number;
  lastUploadAt: number | null;
  lastError: string | null;
}
