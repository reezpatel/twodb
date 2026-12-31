import { dayAt, MINUTE, useToasts } from "@twodb/app-kit";
import { useEffect, useRef } from "react";
import type { Reminder } from "../api/engage.ts";
import { useEngage } from "../parts/context.tsx";
import { useGo } from "../parts/nav.tsx";

const EVERY = 20_000;
/** The clocks of this device and the server may differ. */
const CLOCKS = 10 * MINUTE;
const key = (r: Reminder) => `${r.event.id}/${r.starts_at}/${r.at}`;

/** Says when an event begins soon, while a page of Engage is open. */
export function Reminders() {
  const { host, show, zone } = useEngage();
  const { toast } = useToasts();
  const go = useGo();
  const now = useRef({ show, zone, toast, go });
  now.current = { show, zone, toast, go };
  useEffect(() => {
    let [asked, told, busy, gone] = [0, new Set<string>(), false, false];
    const look = async () => {
      if (busy || document.visibilityState !== "visible") return;
      busy = true;
      const at = Date.now();
      try {
        const all = await host.call("engage.event.reminders", { after: (asked || at) - CLOCKS });
        if (gone) return;
        const { show, zone, toast, go } = now.current;
        // What was due before this page was opened is not news.
        const fresh = asked ? all.filter((r) => !told.has(key(r)) && r.starts_at + Math.max(r.event.ends_at - r.event.starts_at, 15 * MINUTE) > at) : [];
        for (const r of fresh) {
          const day = dayAt(r.starts_at, r.event.all_day ? "UTC" : zone);
          const when = r.event.all_day ? show.day(day) : day === dayAt(at, zone) ? show.time(r.starts_at) : show.full(r.starts_at);
          toast(`${r.event.title || "Without a title"}: ${when}`, { tone: "info", for: 60_000, action: { label: "Open", run: () => go(`/calendar/day/${day}`), undoes: false } });
        }
        told = new Set(all.map(key));
        asked = at;
      } catch {
        // It is asked again soon.
      } finally {
        busy = false;
      }
    };
    void look();
    const timer = setInterval(() => void look(), EVERY);
    document.addEventListener("visibilitychange", look);
    return () => {
      gone = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [host]);
  return null;
}
