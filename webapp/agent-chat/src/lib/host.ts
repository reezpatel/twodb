import type { Answered, CommandInfo, Found, OpenPiece, PromptPartInput, Queued, OptionInfo, Status, ContextUse } from "../api/worker.ts";

/** How a chat is doing, as the list of chats knows it. */
export interface ChatInfo {
  id: string;
  title: string;
  status: Status;
  about: string | null;
  until: number | null;
  last: number;
  seen: number;
  queue: Queued[];
  options: OptionInfo[];
  context: ContextUse | null;
}

/** What the chat window needs from the program around it. In Decode a worker answers, in other plugins their own server. */
export interface ChatHost {
  /** Everything in the log after `after`, then what comes. Over when the chat was deleted; fails with the code `offline` if the connection is lost. */
  open(after: number, most: number | undefined, tell: (piece: OpenPiece) => void, stop: AbortSignal): Promise<void>;
  /** With the same `id` it counts once, so it may be repeated. */
  prompt(id: string, parts: PromptPartInput[]): Promise<unknown>;
  answer(question: string, answers: Answered[]): Promise<unknown>;
  stop(): Promise<unknown>;
  sendNow(): Promise<unknown>;
  /** Without parts, it is removed. */
  changeQueue(id: string, parts: PromptPartInput[]): Promise<unknown>;
  wake(): Promise<unknown>;
  setOption(option: string, value: string): Promise<unknown>;
  seen(n: number): Promise<unknown>;
  commands(): Promise<CommandInfo[]>;
  /** For `@`. Without it, there is none. */
  find?(text: string): Promise<Found>;
  /** Gives the id of the file. Without it, files cannot be added. */
  upload?(file: File): Promise<string>;
  /** `false`: the agent works in a server, not on a machine with files and git. */
  machine?: boolean;
  /** Opens a page outside of the app. */
  openPage(address: string): void;
}
