import type { Host as AnyHost, Shared } from "@twodb/app-kit/lib";
import type { Methods as Kinetic } from "./api/kinetic.ts";

export type Methods = Kinetic & Shared;

/** What is read again if something may have changed. */
export type Area = "start" | "runs" | "approvals" | "credentials";
export const AREAS: Area[] = ["start", "runs", "approvals", "credentials"];

export type PushState = "on" | "off" | "refused";
/** What the screens need from the program around them. */
export interface Host extends AnyHost<Methods, Area> {
  /** Notices while Kinetic is closed. */
  push?: { state(): Promise<PushState | undefined>; ask(): Promise<PushState>; stop(): Promise<PushState> };
  /** The complete address of a path on this server, for services outside. */
  addressOf(path: string): string;
  /** Somebody pressed on a notice. */
  onOpen?(go: (page: string) => void): () => void;
}
