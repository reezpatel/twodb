import { codeOf } from "@twodb/app-kit";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import type { News } from "../api/kinetic.ts";
import { changed, useHost } from "./data.ts";

/**
 * Hears what happens, until the screen is gone. After a lost connection it begins again, and `tell` gets `missed`, as something may
 * have happened in between. Without `run`, about all runs and workflows of the selected spaces.
 */
export function useNews(run: string | null, tell: (n: News) => void, on = true) {
  const host = useHost();
  const last = useRef(tell);
  last.current = tell;
  useEffect(() => {
    if (!on) return;
    const stop = new AbortController();
    void (async () => {
      for (let wait = 1000, first = true; !stop.signal.aborted; ) {
        try {
          await host.stream(
            "kinetic.run.watch",
            { run: run as never },
            (n) => {
              if (n.kind === "still") {
                if (!first && wait > 1000) last.current({ kind: "missed" });
                [first, wait] = [false, 1000];
              } else last.current(n);
            },
            stop.signal,
          );
        } catch (e) {
          // Nothing to wait for: it does not exist, or not for this user.
          if (["cancelled", "not_found", "kinetic.missing", "forbidden"].includes(codeOf(e) ?? "")) return;
        }
        first = false;
        wait = Math.min(wait * 2, 30_000);
        await new Promise((go) => setTimeout(go, wait));
      }
    })();
    return () => stop.abort();
  }, [host, run, on]);
}
/** Keeps lists fresh. Many runs at once are one reading. */
export function useFreshLists() {
  const client = useQueryClient();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useNews(null, () => {
    if (timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = undefined;
      void changed(client, "runs", "approvals");
    }, 700);
  });
  useEffect(() => () => clearTimeout(timer.current), []);
}
