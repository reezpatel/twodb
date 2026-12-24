import type { QueryClient } from "@tanstack/react-query";
import type { ThreadDetails, ThreadInfo } from "../api/engage.ts";
import type { Area } from "../host.ts";

/**
 * Reads what is on the screen again. An open conversation can be large, so it is only read again if its list
 * shows that something is new, or if no list knows it.
 */
export async function refresh(client: QueryClient, areas: Area[]) {
  const isThread = (key: readonly unknown[]) => key[0] === "mail" && key[1] === "thread";
  await client.invalidateQueries({ predicate: ({ queryKey: k }) => (k[0] === "start" || areas.includes(k[0] as Area)) && !isThread(k) });
  if (!areas.includes("mail")) return;
  const listed = new Map<string, ThreadInfo>();
  for (const [, list] of client.getQueriesData<{ threads: ThreadInfo[] }>({ queryKey: ["mail", "list"], type: "active" })) for (const t of list?.threads ?? []) listed.set(t.thread.id, t);
  await client.invalidateQueries({
    predicate: ({ queryKey: k, state }) => {
      if (!isThread(k)) return false;
      const [now, old] = [listed.get(k[2] as string), (state.data as ThreadDetails | undefined)?.info];
      const same = now && old && now.thread.last_at === old.thread.last_at && now.thread.messages === old.thread.messages && now.unread === old.unread && now.labels.join() === old.labels.join();
      return !same;
    },
  });
}
