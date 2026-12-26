import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { HostError } from "../lib/index.ts";

// As `crates/twodb-app` gives them.

export interface Problem {
  code: string;
  message: string;
  data?: unknown;
}
/** A workspace on this device. */
export interface Home {
  id: string;
  server: string;
  /** Empty until the first sync. */
  workspace: string;
  user: string;
  /** It cannot be opened now. */
  problem: Problem | null;
}
export interface Sync {
  home: string;
  offline: boolean;
  signed_out: boolean;
  problem: string | null;
  days_left: number | null;
  /** The first download is not complete. */
  first: boolean;
  /** While much is being downloaded: how many rows are here. */
  rows: number | null;
  last: number | null;
  unsent: boolean;
  refused: number;
  files_waiting: number;
  files_no_space: number;
  files_failed: number;
  blocked: "server_outdated" | "app_outdated" | "different" | "paused" | null;
  started_again: boolean;
}
/** An edit that the server did not accept. It is undone already. */
export interface Refused {
  id: number;
  at: { table: string; key: string[] };
  code: string;
  message: string;
  time: number;
  /** As it was on this device. */
  row: Record<string, unknown> | null;
}
export interface Unsent {
  edits: boolean;
  files: number;
}
export type News =
  | { is: "signed_in"; home: string | null; error: Problem | null }
  | { is: "removed"; home: string; server: string; why: "signed_out" | "access_removed" | "away_too_long"; unsent: Unsent }
  | { is: "link"; link: string };
export type AppEvent = { is: "changed"; home: string; areas: string[] } | ({ is: "sync" } & Sync) | { is: "news" } | { is: "menu"; id: string } | { is: "quit" };

/** Errors as the screens know them. */
export function known(e: unknown): HostError {
  const { code, message } = typeof e === "object" && e ? (e as Partial<Problem>) : { code: undefined, message: undefined };
  return new HostError(code === "server.unreachable" ? "offline" : (code ?? "internal"), message ?? (typeof e === "string" ? e : "Something went wrong."));
}
export async function ask<T = void>(command: string, params?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, params);
  } catch (e) {
    throw known(e);
  }
}
/** The bytes go as they are. The other two are headers, which only take plain letters. */
export async function writeFile(home: string, link: string, file: Blob): Promise<void> {
  try {
    await invoke("write_file", new Uint8Array(await file.arrayBuffer()), { headers: { home, link: encodeURIComponent(link) } });
  } catch (e) {
    throw known(e);
  }
}

const hearing = new Set<(e: AppEvent) => void>();
/** Before the page is drawn, so nothing is missed. */
export const startHearing = () => listen<AppEvent>("app", (e) => hearing.forEach((h) => h(e.payload)));
export function hear(tell: (e: AppEvent) => void): () => void {
  hearing.add(tell);
  return () => void hearing.delete(tell);
}
