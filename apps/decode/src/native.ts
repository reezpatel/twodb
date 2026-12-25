import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { HostError } from "@twodb/app-kit/lib";
import type { Line } from "@twodb/decode-ui";

/** As `src-tauri/src` gives them. */
export interface Home {
  id: string;
  server: string;
  /** Empty until the first sync. */
  workspace: string;
  user: string;
}
export interface Sync {
  home: string;
  offline: boolean;
  signed_out: boolean;
  problem: string | null;
  days_left: number | null;
  /** The first download is not complete. */
  first: boolean;
}
export interface Machine {
  /** `null`: this app does not bring a worker. */
  installed: "no" | "other" | "this" | null;
  /** `null`: none runs. */
  state: { info: { id: string; name: string; version: string; commands: boolean }; hub: { home: { server: string; workspace: string; workspace_name: string; user_name: string; worker: string } | null; problem: string | null }; working: number } | null;
}
export interface Device {
  name: string;
  /** It has no worker and can have none. */
  phone: boolean;
}
/** From another app, with "Share". */
export interface Given {
  text: string;
  files: { name: string; kind: string; problem: "large" | "unreadable" | null }[];
}
interface Events {
  given: null;
  "signed-in": { home?: string | null; error?: { code: string; message: string } };
  removed: { home: string; why: "signed_out" | "access_removed" | "away_too_long" };
  changed: { home: string; areas: string[] };
  sync: Sync;
}

/** Errors as the screens know them. */
export async function ask<T>(command: string, params?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, params);
  } catch (e) {
    const { code, message } = typeof e === "object" && e ? (e as { code?: string; message?: string }) : { message: String(e) };
    throw new HostError(code === "server.unreachable" || code === "worker.unreachable" ? "offline" : (code ?? "internal"), message ?? "Something went wrong.");
  }
}
export function on<E extends keyof Events>(event: E, tell: (e: Events[E]) => void): () => void {
  const ends = listen<Events[E]>(event, (e) => tell(e.payload));
  return () => void ends.then((end) => end());
}

/** To the worker of this machine, or with `home` and `worker` to one elsewhere. */
export async function connect(place: { home?: string; worker?: string }, stop: AbortSignal): Promise<Line> {
  const line = crypto.randomUUID();
  const early: string[] = [];
  let hear: ((text: string) => void) | undefined;
  let over = false;
  const gone: (() => void)[] = [];
  const tell = new Channel<string | null>((text) => {
    if (text === null) {
      over = true;
      for (const g of gone) g();
    } else if (hear) hear(text);
    else early.push(text);
  });
  await ask("connect", { line, ...place, tell });
  const close = () => void ask("close", { line }).catch(() => {});
  if (stop.aborted) {
    close();
    throw new HostError("cancelled", "Stopped.");
  }
  // One after the other, as calls that run at the same time could overtake each other.
  let waiting: string[] = [];
  let sending = false;
  const send = async () => {
    if (sending) return;
    sending = true;
    while (waiting.length && !over) {
      const messages = waiting;
      waiting = [];
      await ask("send", { line, messages }).catch(() => {});
    }
    sending = false;
  };
  return {
    send(text) {
      waiting.push(text);
      void send();
    },
    close,
    onMessage(f) {
      hear = f;
      for (const t of early.splice(0)) f(t);
    },
    onClose: (f) => void (over ? f() : gone.push(f)),
  };
}
