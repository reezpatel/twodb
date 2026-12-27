import { codeOf, messageOf } from "@twodb/app-kit/lib";

/** After these, trying again changes nothing. */
const FOR_GOOD = ["cancelled", "membrain.not_found", "not_found", "forbidden", "method_not_found"];
const PAUSES = [500, 1_000, 2_000, 5_000, 10_000, 20_000];

export interface Followed {
  /** `heard` tells about signs of life. It is over when the server ends it. */
  open: (stop: AbortSignal, heard: () => void) => Promise<void>;
  /** Nothing new comes at the moment, or it does again. */
  offline?: (why: string | undefined) => void;
  /** The server says something at least every 20 seconds. */
  silence?: number;
  pauses?: number[];
}
/** Keeps a stream of the server open until `stop`. Gives why it is over: the server ended it, or nobody can look at it. */
export async function follow({ open, offline, silence = 50_000, pauses = PAUSES }: Followed, stop: AbortSignal): Promise<"over" | "gone" | "stopped"> {
  for (let tries = 0; !stop.aborted; ) {
    const one = new AbortController();
    let last = Date.now();
    const heard = () => {
      last = Date.now();
      if (tries) offline?.(undefined);
      tries = 0;
    };
    // A connection can be dead without anybody telling.
    const watch = setInterval(() => Date.now() - last > silence && one.abort(), Math.min(silence, 5_000));
    try {
      await open(AbortSignal.any([stop, one.signal]), heard);
      return "over";
    } catch (e) {
      if (stop.aborted) return "stopped";
      if (!one.signal.aborted && FOR_GOOD.includes(codeOf(e) ?? "")) return "gone";
      offline?.(codeOf(e) === "offline" || one.signal.aborted ? "The server cannot be reached. It is tried again by itself." : messageOf(e));
    } finally {
      clearInterval(watch);
    }
    await pause(pauses[Math.min(tries++, pauses.length - 1)]!, stop);
  }
  return "stopped";
}
/** Shorter if the network comes back, or somebody looks at the page again. */
function pause(ms: number, stop: AbortSignal) {
  return new Promise<void>((ok) => {
    const page = globalThis.document;
    const done = () => {
      clearTimeout(timer);
      stop.removeEventListener("abort", done);
      globalThis.removeEventListener?.("online", done);
      page?.removeEventListener("visibilitychange", seen);
      ok();
    };
    const seen = () => page.visibilityState === "visible" && done();
    const timer = setTimeout(done, ms);
    stop.addEventListener("abort", done);
    globalThis.addEventListener?.("online", done);
    page?.addEventListener("visibilitychange", seen);
  });
}
