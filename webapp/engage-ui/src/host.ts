import type { Host as AnyHost, Shared } from "@twodb/app-kit/lib";
import type { Methods as Engage } from "./api/engage.ts";

export type Methods = Engage & Shared;

/** What may have changed. */
export type Area = "mail" | "calendar" | "contacts" | "sms" | "settings";
export const AREAS: Area[] = ["mail", "calendar", "contacts", "sms", "settings"];

/** What the screens need from the program around them: the website, or the Mac app. */
export interface Host extends AnyHost<Methods, Area> {
  /** Asks to open `mailto:` links with Engage. Missing if that is not possible, or set by the program itself. */
  handleMailto?(): void;
  /** Reminders while Engage is closed. Missing if the program around has none. */
  push?: Push;
}
export interface Push {
  /** `undefined` if it is not possible here, `refused` if the user has forbidden it to the browser. */
  state(): Promise<"on" | "off" | "refused" | undefined>;
  /** Asks the user. */
  ask(): Promise<"on" | "off" | "refused">;
  stop(): Promise<"off">;
}
