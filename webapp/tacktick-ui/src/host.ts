import type { Host as AnyHost, Shared } from "@twodb/app-kit/lib";
import type { Methods as Tacktick } from "./api/tacktick.ts";

export type Methods = Tacktick & Shared;

/** What may have changed. `tickets` are lists of them, `ticket` is one with all its parts. */
export type Area = "tickets" | "ticket" | "habits" | "notices";
export const AREAS: Area[] = ["tickets", "ticket", "habits", "notices"];

/** What the screens need from the program around them: the website, or an app. */
export interface Host extends AnyHost<Methods, Area> {
  /** The address of a page, such as `TT-42`, to give it to others. */
  addressOf(page: string): string;
}
