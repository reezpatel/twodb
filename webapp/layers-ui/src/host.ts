import type { Host as AnyHost, Shared } from "@twodb/app-kit/lib";
import type { Methods as Layers } from "./api/layers.ts";

export type Methods = Layers & Shared;

/** What is read again if something may have changed. A board that is open hears of it by itself. */
export type Area = "start" | "found";
export const AREAS: Area[] = ["start", "found"];

/** What the screens need from the program around them. */
export interface Host extends AnyHost<Methods, Area> {
  /** The whole address of a page, to give it to others, such as `b/<id>`. */
  addressOf(page: string): string;
}
