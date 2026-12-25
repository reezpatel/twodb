import type { Host as AnyHost, Shared } from "@twodb/app-kit/lib";
import type { Methods as Cord } from "./api/cord.ts";
import type { Place } from "./lib/store.ts";

export type Methods = Cord & Shared;
/** What the pages with lists read. The chats themselves are in the store, see `lib/store.ts`. */
export type Area = "threads" | "starred" | "calls" | "search" | "media";
export const AREAS: Area[] = ["threads", "starred", "calls", "search", "media"];

/** What the screens need from the program around them. */
export interface Host extends AnyHost<Methods, Area> {
  /** The address of a page, such as `/chat/01K8..`. */
  addressOf(page: string): string;
  /** Notifications while the app is closed. Missing if this is not possible here. */
  push?: Push;
  /** The user has read up to this message, so notifications about it can go away. */
  onRead?(place: Place, upTo: number): void;
  /** Tells the page that a notification wants to open, such as `/chat/01K8..`. */
  onOpen?(go: (page: string) => void): () => void;
}
export interface Push {
  /** Undefined if the server or the browser cannot do it. */
  state(): Promise<"on" | "off" | "refused" | undefined>;
  /** Asks the user, so only call it after a button was pressed. Gives the new state. */
  ask(): Promise<"on" | "off" | "refused">;
  stop(): Promise<"on" | "off" | "refused">;
}
