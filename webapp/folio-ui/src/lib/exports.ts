import { codeOf, messageOf, newId, type Id } from "@twodb/app-kit/lib";
import type { ExportState, StartExport } from "../api/folio.ts";
import type { Host } from "../host.ts";
import { today } from "./rows.ts";

/** What somebody wants to have as a file. */
export type Wanted = Pick<StartExport, "page" | "below"> & { view?: StartExport["view"]; /** For the user. */ name: string };
export interface Exported extends Wanted {
  id: Id<"Export">;
  state: ExportState | "Starting";
}
export const isOver = (e: Exported) => e.state !== "Starting" && !("Working" in e.state);

/** Exports of this window. They go on when their dialog is closed. */
export class Exports {
  state: readonly Exported[] = [];
  private host: Host;
  private pause: number;
  private listeners = new Set<() => void>();
  private ended = false;
  constructor(host: Host, pause = 1500) {
    this.host = host;
    this.pause = pause;
  }
  subscribe = (tell: () => void) => (this.listeners.add(tell), () => void this.listeners.delete(tell));
  get = () => this.state;
  start(wanted: Wanted): Id<"Export"> {
    const id = newId<"Export">();
    this.set([...this.state, { ...wanted, id, state: "Starting" }]);
    void this.follow(id, wanted);
    return id;
  }
  forget = (id: string) => this.set(this.state.filter((e) => e.id !== id));
  /** Saves the file. Its link does not last, so there is a new one each time. */
  async save(id: Id<"Export">): Promise<void> {
    const state = await this.host.call("folio.export.get", { id });
    if ("Ready" in state) this.host.openFile(state.Ready.link);
    this.put(id, state);
  }
  end() {
    this.ended = true;
  }

  private async follow(id: Id<"Export">, { page, below, view }: Wanted) {
    const wait = (times = 1) => new Promise((ok) => setTimeout(ok, this.pause * times));
    let started = false;
    while (!this.ended && this.state.some((e) => e.id === id)) {
      try {
        // Sending it again is safe, as the id is the same.
        if (!started) await this.host.call("folio.export.start", { id, page, below, view: view ?? null, today: today() });
        started = true;
        const state = await this.host.call("folio.export.get", { id });
        this.put(id, state);
        if (!("Working" in state)) return;
      } catch (e) {
        if (codeOf(e) !== "offline" && codeOf(e) !== "too_many_requests") return this.put(id, { Failed: { message: messageOf(e) } });
        await wait(2);
      }
      await wait();
    }
  }
  private put(id: string, state: ExportState) {
    this.set(this.state.map((e) => (e.id === id ? { ...e, state } : e)));
  }
  private set(next: readonly Exported[]) {
    this.state = next;
    this.listeners.forEach((l) => l());
  }
}
