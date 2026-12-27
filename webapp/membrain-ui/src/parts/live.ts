import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { News } from "../api/membrain.ts";
import { AREAS, type Area, type Host } from "../host.ts";
import { follow } from "../lib/follow.ts";
import { changed } from "./data.ts";

const OF: Record<News, Area[]> = { nora: ["start"], niris: ["niris", "start"], surfaces: ["surfaces", "start"], settings: ["settings", "start"], all: AREAS, still: [] };

/** Reads again what has changed on the server, and everything after a lost connection. Many changes at once are one reading. */
export function useFresh(host: Host) {
  const client = useQueryClient();
  useEffect(() => {
    const stop = new AbortController();
    const wanted = new Set<Area>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      timer = undefined;
      const areas = [...wanted];
      wanted.clear();
      void changed(client, ...areas);
    };
    void follow(
      {
        open: (stop, heard) =>
          host.stream(
            "membrain.watch",
            {},
            (n) => {
              heard();
              for (const a of OF[n] ?? AREAS) wanted.add(a);
              if (wanted.size) timer ??= setTimeout(read, 250);
            },
            stop,
            heard,
          ),
      },
      stop.signal,
    );
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  }, [host, client]);
}
