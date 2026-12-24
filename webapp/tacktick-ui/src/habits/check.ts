import { useQueryClient } from "@tanstack/react-query";
import { messageOf, useToasts } from "@twodb/app-kit";
import type { HabitInfo } from "../api/tacktick.ts";
import { withCount } from "../lib/days.ts";
import { changed, useHost } from "../parts/data.ts";

const KEY = ["habits", "tacktick.habit.list"];
/** Check-ins that are on their way. Reading between two of them would show a number from before. */
let running = 0;

/** Counts at once, and says so if it did not work. Streaks come from the server. */
export function useCheck() {
  const host = useHost();
  const client = useQueryClient();
  const { toast } = useToasts();
  const run = async (h: HabitInfo, day: string, undo: boolean) => {
    running++;
    await client.cancelQueries({ queryKey: KEY });
    client.setQueriesData<HabitInfo[]>({ queryKey: KEY }, (all) => all?.map((x) => (x.habit.id === h.habit.id ? withCount(x, day, undo ? -1 : 1) : x)));
    try {
      await host.call("tacktick.habit.check", { id: h.habit.id, day, undo });
    } catch (e) {
      toast(messageOf(e), { tone: "error" });
    }
    if (!--running) void changed(client, "habits");
  };
  return { add: (h: HabitInfo, day: string) => void run(h, day, false), undo: (h: HabitInfo, day: string) => void run(h, day, true) };
}
