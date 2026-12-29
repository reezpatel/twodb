import type { Host as AnyHost, Shared } from "@twodb/app-kit/lib";
import type { Methods as Fincal } from "./api/fincal.ts";

export type Methods = Fincal & Shared;
export type Area = "accounts" | "transactions" | "planning" | "wealth" | "reports" | "suggestions" | "settings";
export const AREAS: Area[] = ["accounts", "transactions", "planning", "wealth", "reports", "suggestions", "settings"];
export interface Host extends AnyHost<Methods, Area> {}
export type { Id } from "@twodb/app-kit/lib";
