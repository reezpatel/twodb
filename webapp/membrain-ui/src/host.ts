import type { Host as AnyHost, Shared } from "@twodb/app-kit/lib";
import type { Methods as Membrain } from "./api/membrain.ts";

export type Methods = Membrain & Shared;

/** What is read again if something may have changed. */
export type Area = "start" | "niris" | "surfaces" | "settings";
export const AREAS: Area[] = ["start", "niris", "surfaces", "settings"];

export type PushState = "on" | "off" | "refused";
/** What the screens need from the program around them. */
export interface Host extends AnyHost<Methods, Area> {
  /** Notices while Membrain is closed. */
  push?: { state(): Promise<PushState | undefined>; ask(): Promise<PushState>; stop(): Promise<PushState> };
  /** Somebody pressed on a notice. */
  onOpen?(go: (page: string) => void): () => void;
}
