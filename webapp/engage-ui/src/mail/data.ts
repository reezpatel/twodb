import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";
import type { ListThreads, ThreadDetails, ThreadInfo } from "../api/engage.ts";
import { messageOf, type Host } from "../host.ts";
import { apply, fits, inverse, mergeFirst, requests, type Patch } from "../lib/threads.ts";
import { useHost } from "../parts/context.tsx";
import { changed } from "../parts/data.ts";
import { useToasts } from "../parts/toasts.tsx";

export type ListQuery = Omit<ListThreads, "after" | "count">;
interface List {
  threads: ThreadInfo[];
  next: string | null;
}
const LIST = ["mail", "list"];
const listKey = (q: ListQuery) => [...LIST, q];
export const threadKey = (id: string) => ["mail", "thread", id];
const PAGE = 50;

/** A list that grows while scrolling. Reading it again only asks for the first page. */
export function useThreads(q: ListQuery) {
  const host = useHost();
  const client = useQueryClient();
  const key = listKey(q);
  const list = useQuery({
    queryKey: key,
    queryFn: async (): Promise<List> => {
      const page = await host.call("engage.thread.list", { ...q, after: null, count: PAGE });
      const old = client.getQueryData<List>(key);
      const all = old && page.next ? mergeFirst(page.threads, old.threads) : null;
      return all ? { threads: all, next: old!.next } : page;
    },
  });
  const loading = useRef<string>(undefined);
  const [problem, setProblem] = useState<string>();
  const name = JSON.stringify(key);
  const more = useCallback(async () => {
    const after = client.getQueryData<List>(key)?.next;
    if (!after || loading.current === name + after) return;
    loading.current = name + after;
    try {
      const page = await host.call("engage.thread.list", { ...q, after, count: PAGE });
      client.setQueryData<List>(key, (now) => {
        if (!now || now.next !== after) return now; // it was read anew meanwhile
        const ids = new Set(now.threads.map((t) => t.thread.id));
        return { threads: [...now.threads, ...page.threads.filter((t) => !ids.has(t.thread.id))], next: page.next };
      });
      setProblem(undefined);
    } catch (e) {
      setProblem(messageOf(e));
    } finally {
      loading.current = undefined;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `name` stands for the query
  }, [host, client, name]);
  return { list, more, problem };
}

/** Changes what is on the screen at once. Gives a function that puts it back. */
function show(client: QueryClient, changes: [ThreadInfo, Patch][]): () => void {
  const patches = new Map(changes.map(([t, p]) => [t.thread.id, p]));
  const lists = client.getQueriesData<List>({ queryKey: LIST });
  for (const [key, list] of lists) {
    if (!list?.threads.some((t) => patches.has(t.thread.id))) continue;
    const q = key[2] as ListQuery;
    const threads = list.threads.flatMap((t) => {
      const p = patches.get(t.thread.id);
      const n = p ? apply(t, p) : t;
      return !p || fits(n, q) ? [n] : [];
    });
    client.setQueryData<List>(key, { ...list, threads });
  }
  for (const [id, p] of patches) client.setQueryData<ThreadDetails>(threadKey(id), (d) => d && { ...d, info: apply(d.info, p) });
  return () => {
    for (const [key, was] of lists) {
      client.setQueryData<List>(key, (now) => {
        if (!now || !was) return now;
        const back = was.threads.filter((t) => patches.has(t.thread.id));
        const rest = now.threads.filter((t) => !patches.has(t.thread.id));
        return { ...now, threads: [...rest, ...back].sort((a, b) => b.thread.last_at - a.thread.last_at) };
      });
    }
    for (const [t] of changes) client.setQueryData<ThreadDetails>(threadKey(t.thread.id), (d) => d && { ...d, info: t });
  };
}
async function send(host: Host, changes: [ThreadInfo, Patch][]) {
  for (const r of requests(changes)) await host.call("engage.thread.change", r);
}

/** Changes conversations. With a message, it can be undone. */
export function useChange() {
  const host = useHost();
  const client = useQueryClient();
  const { toast } = useToasts();
  return useCallback(
    (threads: ThreadInfo[], patch: Patch, message?: string) => {
      const changes = threads.map((t): [ThreadInfo, Patch] => [t, patch]);
      const back = threads.map((t): [ThreadInfo, Patch] => [apply(t, patch), inverse(t, patch)]);
      const run = async (what: [ThreadInfo, Patch][], put: () => () => void) => {
        // What is being read right now does not know about it yet.
        await client.cancelQueries({ queryKey: ["mail"] });
        const undo = put();
        try {
          await send(host, what);
        } catch (e) {
          undo();
          // There is nothing to undo any more.
          said();
          toast(messageOf(e), { tone: "error" });
          await changed(client, "mail");
          return false;
        }
        await changed(client, "mail");
        return true;
      };
      let restore = () => {};
      let said = () => {};
      const first = run(changes, () => (restore = show(client, changes)));
      if (!message) return;
      // Never before the change itself has arrived; otherwise that would win.
      const undo = () => {
        restore();
        void first.then(
          (worked) =>
            worked &&
            run(back, () => {
              restore();
              return () => {};
            }),
        );
      };
      said = toast(message, { action: { label: "Undo", run: undo } });
    },
    [host, client, toast],
  );
}
export type Change = ReturnType<typeof useChange>;

export const many = (n: number) => (n === 1 ? "Conversation" : `${n} conversations`);

/** What one can do with one or many conversations, the same in the list, in a conversation and by key. */
export function useThreadActions(onMoved?: (threads: ThreadInfo[]) => void) {
  const change = useChange();
  const moved = useRef(onMoved);
  moved.current = onMoved;
  return useMemo(() => {
    const move = (place: NonNullable<Patch["place"]>, word: string) => (all: ThreadInfo[]) => {
      if (!all.length) return;
      moved.current?.(all);
      change(all, { place, snooze: null }, `${many(all.length)} ${word}`);
    };
    return {
      change,
      archive: move("archive", "archived"),
      trash: move("trash", "moved to the trash"),
      spam: move("spam", "marked as spam"),
      inbox: move("inbox", "moved to the inbox"),
      star: (all: ThreadInfo[]) => change(all, { starred: !all.every((t) => t.thread.starred) }),
      read: (all: ThreadInfo[], read: boolean) => change(all, { read }, all.length > 1 ? `${many(all.length)} marked as ${read ? "read" : "unread"}` : undefined),
      mute: (all: ThreadInfo[], muted: boolean) => change(all, { muted }, `${many(all.length)} ${muted ? "muted" : "no longer muted"}`),
      snooze: (all: ThreadInfo[], at: number | null, when = "") => {
        moved.current?.(all);
        change(all, { snooze: at }, at === null ? `${many(all.length)} back in the inbox` : `${many(all.length)} snoozed until ${when}`);
      },
    };
  }, [change]);
}
export type ThreadActions = ReturnType<typeof useThreadActions>;
