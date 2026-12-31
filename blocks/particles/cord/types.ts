import type { SentState } from "../../src";
import type { ShowToast } from "../parts/toasts";

export interface Person {
  id: string;
  name: string;
  about?: string;
  agent?: boolean;
  online?: boolean;
  /** Such as `last seen 14:20`. Missing if they do not show it. */
  seen?: string;
  /** Not in the workspace any more. */
  left?: boolean;
}

export interface Attachment {
  id: string;
  name: string;
  kind: string;
  size: number;
  /** Pictures only. */
  src?: string;
  width?: number;
  height?: number;
  progress?: number;
  error?: string;
}

export interface CallInfo {
  video: boolean;
  state: "ended" | "missed" | "declined";
  lasted?: string;
}

export interface Message {
  id: string;
  /** Who wrote it, called, or did what the notice says. */
  by: string;
  day: string;
  time: string;
  kind?: "text" | "voice" | "call" | "notice";
  /** A mention is made with `at()`. */
  text?: string;
  files?: Attachment[];
  millis?: number;
  call?: CallInfo;
  reactions?: { emoji: string; by: string[] }[];
  quote?: string;
  /** The message whose thread it is in, and whether the chat shows it too. */
  thread?: string;
  also?: boolean;
  forwarded?: boolean;
  edited?: boolean;
  deleted?: boolean;
  starred?: boolean;
  pinned?: boolean;
  state?: SentState;
}

export interface Chat {
  id: string;
  kind: "direct" | "group";
  title: string;
  about?: string;
  members: string[];
  admins: string[];
  onlyAdminsWrite?: boolean;
  messages: Message[];
  unread?: number;
  /** The first one that was not seen yet. */
  newFrom?: string;
  marked?: boolean;
  mentioned?: boolean;
  pinned?: boolean;
  muted?: string;
  /** While muted: still told about mentions. */
  mentions?: boolean;
  archived?: boolean;
  typing?: string[];
  /** How many replies are new in a thread, and the threads that are not followed. */
  threadNews?: Record<string, number>;
  unfollowed?: string[];
}

export interface PastCall {
  id: string;
  chat: string;
  mine: boolean;
  time: string;
  call: CallInfo;
}

export interface Draft {
  text: string;
  files: Attachment[];
  quote?: string;
  editing?: string;
  /** What was written before editing began. */
  kept?: string;
  also?: boolean;
}

export interface ScreenProps {
  page: string;
  query: URLSearchParams;
  state: string | null;
  dialog: string | null;
  go: (path: string) => void;
  setQuery: (values: Record<string, string | null>) => void;
  toast: ShowToast;
}

