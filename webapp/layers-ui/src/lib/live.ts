import { codeOf } from "@twodb/app-kit/lib";
import type { BoardInfo, News } from "../api/layers.ts";
import type { Host } from "../host.ts";

export interface LiveOptions {
  tell: (news: News) => void;
  /** Whether there is a connection. */
  online: (yes: boolean) => void;
  onError: (e: unknown) => void;
  retry?: number;
  /** The server says something every 20 seconds. After so long without a word, the connection is dead. */
  silence?: number;
}
/** Listens to what others change, and connects again whenever that breaks. */
export function listen(host: Host, board: BoardInfo["id"], o: LiveOptions): { end: () => void; tryNow: () => void } {
  const stop = new AbortController();
  let wake = () => {};
  void (async () => {
    const first = o.retry ?? 1000;
    let wait = first;
    while (!stop.signal.aborted) {
      const here = new AbortController();
      const cut = () => here.abort();
      stop.signal.addEventListener("abort", cut);
      let silence: ReturnType<typeof setTimeout> | undefined;
      const heard = () => {
        clearTimeout(silence);
        silence = setTimeout(cut, o.silence ?? 50_000);
      };
      let error: unknown;
      heard();
      try {
        await host.stream(
          "layers.live",
          { board },
          (news) => {
            if (stop.signal.aborted) return;
            if (news === "Ready") (wait = first), o.online(true);
            o.tell(news);
          },
          here.signal,
          heard,
        );
      } catch (e) {
        error = e;
      }
      clearTimeout(silence);
      stop.signal.removeEventListener("abort", cut);
      if (stop.signal.aborted) return;
      o.online(false);
      if (error && !["offline", "cancelled"].includes(codeOf(error) ?? "")) o.onError(error);
      // Not all windows at the same moment, after the server was away.
      const ms = wait * (0.7 + Math.random() * 0.6);
      wait = Math.min(wait * 2, first * 20);
      await new Promise<void>((ok) => {
        const t = setTimeout(ok, ms);
        wake = () => (clearTimeout(t), ok());
      });
    }
  })();
  return { end: () => (stop.abort(), wake()), tryNow: () => wake() };
}
