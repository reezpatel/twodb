import type { Host as AnyHost, Shared } from "@twodb/app-kit/lib";
import type { Methods as TwoDriveMethods } from "./api/twodrive.ts";

export type Methods = TwoDriveMethods & Shared;
export type Area = "start" | "nodes" | "recent" | "starred" | "shared" | "trash" | "usage" | "mounts" | "operations";
export const AREAS: Area[] = ["start", "nodes", "recent", "starred", "shared", "trash", "usage", "mounts", "operations"];

/** The online website or another app-kit host. TwoDrive has no spaces. */
export interface Host extends AnyHost<Methods, Area> {}
