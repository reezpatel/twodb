import { messageOf, newId, type Id } from "@twodb/app-kit/lib";
import type { UploadLink } from "../api/folio.ts";
import type { Host } from "../host.ts";
import type { PageId } from "./tree.ts";

export interface Upload {
  id: Id<"Attached">;
  page: PageId;
  data: File;
  /** Column and row, if it is not in the text of the page. */
  cell?: [string, string];
  progress: number;
  error?: string;
}
export const MOST_BYTES = 5_000_000_000;

/** Files on their way. They go on when their page is left. */
export class Uploads {
  state: ReadonlyMap<string, Upload> = new Map();
  private host: Host;
  private busy: (on: boolean) => void;
  private listeners = new Set<() => void>();
  private stop = new AbortController();
  /** One after the other, so a big one does not slow all of them. */
  private line: Promise<unknown> = Promise.resolve();
  constructor(host: Host, busy: (on: boolean) => void) {
    this.host = host;
    this.busy = busy;
  }
  subscribe = (tell: () => void) => (this.listeners.add(tell), () => void this.listeners.delete(tell));
  get = () => this.state;
  /** Tells the server about a file. Only then a block can have it. */
  async add(page: PageId, data: File, cell?: [string, string]): Promise<Id<"Attached">> {
    const id = newId<"Attached">();
    const link = await this.link({ id, page, data, cell });
    this.put({ id, page, data, cell, progress: 0 });
    this.send(id, link);
    return id;
  }
  again(id: string) {
    const u = this.state.get(id);
    if (!u?.error) return;
    this.put({ ...u, progress: 0, error: undefined });
    this.send(id);
  }
  end() {
    this.stop.abort();
    this.listeners.clear();
  }
  private link = ({ id, page, data, cell }: Pick<Upload, "id" | "page" | "data" | "cell">): Promise<UploadLink> =>
    this.host.call("folio.file.add", { id, page, cell: cell ?? null, name: data.name || "file", size: data.size, kind: data.type || "application/octet-stream" });
  private send(id: string, link?: UploadLink) {
    this.line = this.line.then(async () => {
      const u = this.state.get(id);
      if (!u || this.stop.signal.aborted) return;
      try {
        // A link does not last for ever, and this may have waited.
        const to = link && this.state.size === 1 ? link : await this.link(u);
        await this.host.sendFile(to, u.data, (part) => this.put({ ...u, progress: Math.min(part, 0.99) }), this.stop.signal);
        await this.host.call("folio.file.finish", { id: u.id });
        this.put(undefined, id);
      } catch (e) {
        if (!this.stop.signal.aborted) this.put({ ...u, error: messageOf(e) });
      }
    });
  }
  private put(u: Upload | undefined, id = u!.id as string) {
    const next = new Map(this.state);
    if (u) next.set(id, u);
    else next.delete(id);
    this.state = next;
    this.busy([...next.values()].some((x) => !x.error));
    this.listeners.forEach((l) => l());
  }
}
