import type { QueryClient } from "@tanstack/react-query";
import { messageOf, newId } from "@twodb/app-kit";
import { useSyncExternalStore } from "react";
import type { TicketFileRow } from "../api/tacktick.ts";
import type { Host } from "../host.ts";
import { setUnsaved } from "../lib/unsaved.ts";
import { changed } from "../parts/data.ts";

/** A file on its way. It goes on when its ticket is closed. */
export interface Upload {
  row: TicketFileRow;
  data: File;
  progress: number;
  error?: string;
  stop: AbortController;
}
let all: Upload[] = [];
const listeners = new Set<() => void>();
function put(next: Upload[]) {
  all = next;
  setUnsaved("files", all.some((u) => !u.error));
  listeners.forEach((l) => l());
}
const change = (id: string, part: Partial<Upload>) => put(all.map((u) => (u.row.id === id ? { ...u, ...part } : u)));
const without = (id: string) => put(all.filter((u) => u.row.id !== id));
const subscribe = (tell: () => void) => (listeners.add(tell), () => void listeners.delete(tell));

export const useUploads = (ticket: string) => useSyncExternalStore(subscribe, () => all).filter((u) => u.row.ticket_id === ticket);

export const TABLE = "tacktick__ticket_file";
async function send(host: Host, client: QueryClient, { row, data, stop }: Upload) {
  try {
    await host.call("tacktick.ticket.attach", { file: row, remove: false });
    const place = { table: TABLE, key: [row.ticket_id, row.id], file: row.file! };
    const link = await host.call("kernel.file.upload_link", { ...place, size: row.size, kind: row.kind });
    await host.sendFile(link, data, (progress) => change(row.id, { progress: Math.min(progress, 0.99) }), stop.signal);
    await host.call("kernel.file.finish", place);
    await changed(client, "ticket", "tickets");
    without(row.id);
  } catch (e) {
    if (!stop.signal.aborted) change(row.id, { error: messageOf(e) });
  }
}
/** One after the other, so a big one does not slow all of them. */
export async function upload(host: Host, client: QueryClient, ticket: string, user: string, files: File[]) {
  const news = files.map(
    (f): Upload => ({
      row: { id: newId<"TicketFileRow">(), ticket_id: ticket, name: f.name, kind: f.type || "application/octet-stream", size: f.size, file: newId<"File">(), added_by: user, added_at: Date.now() },
      data: f, progress: 0, stop: new AbortController(),
    }),
  );
  put([...all, ...news]);
  for (const u of news) if (!u.stop.signal.aborted) await send(host, client, u);
}
/** With new ids, as half of the first try may be there. */
export async function again(host: Host, client: QueryClient, old: Upload) {
  const next: Upload = { ...old, row: { ...old.row, id: newId<"TicketFileRow">(), file: newId<"File">() }, progress: 0, error: undefined, stop: new AbortController() };
  put(all.map((u) => (u === old || u.row.id === old.row.id ? next : u)));
  await host.call("tacktick.ticket.attach", { file: old.row, remove: true }).catch(() => {}); // it may not have got that far
  await send(host, client, next);
}
export async function stop(host: Host, client: QueryClient, u: Upload) {
  u.stop.abort();
  without(u.row.id);
  await host.call("tacktick.ticket.attach", { file: u.row, remove: true }).catch(() => {});
  await changed(client, "ticket", "tickets");
}
