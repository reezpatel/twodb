import type { ReactNode } from "react";

import type { ShowToast } from "../parts/toasts";
export type { ShowToast };
export interface ScreenProps {
  page: string;
  query: URLSearchParams;
  state: string | null;
  dialog: string | null;
  go: (path: string) => void;
  setQuery: (values: Record<string, string | null>) => void;
  openDialog: (dialog: string | null) => void;
  toast: ShowToast;
}
export interface MailThread {
  id: string;
  people: string;
  subject: string;
  snippet: string;
  time: string;
  unread?: boolean;
  starred?: boolean;
  count?: number;
  labels?: { name: string; color: string }[];
  files?: boolean;
  snoozed?: boolean;
  account?: string;
}
export interface Contact {
  id: string;
  name: string;
  email: string;
  phone: string;
  company?: string;
  role?: string;
  starred?: boolean;
  group: string;
  source?: "TwoDB" | "Phone";
  note?: string;
}
export interface SmsThread {
  id: string;
  name: string;
  snippet: string;
  time: string;
  unread?: boolean;
  sim?: string;
  code?: string;
  labels?: string[];
}
export interface LoadedProps {
  state: string | null;
  children: ReactNode;
  empty?: ReactNode;
  title: string;
}

