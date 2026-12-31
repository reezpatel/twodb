import type { Host as AnyHost, Shared, Space } from "@twodb/app-kit/lib";
import type { Methods as Folio } from "./api/folio.ts";

export type Methods = Folio & Shared;

/** What the pages read again if something may have changed. `start` is the tree, `rows` are numbers and totals of databases. */
export type Area = "start" | "trash" | "links" | "versions" | "found" | "database" | "rows";
export const AREAS: Area[] = ["start", "trash", "links", "versions", "found", "database", "rows"];

/** What the screens need from the program around them: the website, or an app. It works in exactly one space. */
export interface Host extends AnyHost<Methods, Area> {
  /** The only space that calls and cached queries may read or change. */
  space: { id: Space["id"]; name: string };
  /** The whole address of a page of this space, to give it to others. `page` is what follows the space, such as `p/<id>`. */
  addressOf(page: string): string;
  /** The page that was open last in this space. Only its id is kept. */
  last: { get(): string | undefined; set(page: string): void };
}
