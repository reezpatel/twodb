import { keepPreviousData, useQueries, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef } from "react";
import type { Filter, TicketInfo, TicketPage } from "../api/tacktick.ts";
import type { Host } from "../host.ts";
import { useHost } from "./data.ts";

/** What a list asks for. */
export type Asked = { smart: string; today: string } | { board: string | null; filter: Filter; sort: string };
export interface TicketList {
  tickets: TicketInfo[];
  /** Whether there are others that are not here yet. */
  more: boolean;
  loading: boolean;
  error: unknown;
  loadMore: () => void;
  again: () => void;
}
const FIRST = 100;
/** The server gives no more at once. */
const MOST = 500;
/** How many each list shows, as long as the page is open. */
const wanted = new Map<string, number>();

export const listKey = (a: Asked) => ["tickets", "list", a] as const;
const nameOf = (a: Asked) => JSON.stringify(a);

/** The first so many, as one list, so nothing is missing or there twice if something was added meanwhile. */
async function load(host: Host, a: Asked, count: number): Promise<TicketPage> {
  const all: TicketInfo[] = [];
  let after: string | null = null;
  do {
    const part = { after, count: Math.min(MOST, count - all.length) };
    const page: TicketPage = await ("smart" in a ? host.call("tacktick.ticket.smart", { list: a.smart, today: a.today, ...part }) : host.call("tacktick.ticket.list", { ...a, ...part }));
    all.push(...page.tickets);
    after = page.next;
  } while (after && all.length < count);
  const seen = new Set<string>();
  return { tickets: all.filter((t) => !seen.has(t.ticket.id) && seen.add(t.ticket.id)), next: after };
}

/** Several lists, such as one for each column. */
export function useLists(asked: Asked[]): TicketList[] {
  const host = useHost();
  const client = useQueryClient();
  const all = useQueries({ queries: asked.map((a) => ({ queryKey: listKey(a), queryFn: () => load(host, a, wanted.get(nameOf(a)) ?? FIRST), placeholderData: keepPreviousData })) });
  const now = useRef({ asked, all });
  now.current = { asked, all };
  const loadMore = useCallback(
    (i: number) => {
      const [a, q] = [now.current.asked[i], now.current.all[i]];
      if (!a || !q?.data?.next || q.isFetching) return;
      wanted.set(nameOf(a), q.data.tickets.length * 2);
      void client.refetchQueries({ queryKey: listKey(a), exact: true });
    },
    [client],
  );
  // The same functions for the same lists, so rows are not drawn again without a reason.
  const count = asked.length;
  const calls = useMemo(() => Array.from({ length: count }, (_, i) => ({ loadMore: () => loadMore(i), again: () => void now.current.all[i]?.refetch() })), [count, loadMore]);
  return all.map((q, i) => ({ tickets: q.data?.tickets ?? NONE, more: !!q.data?.next, loading: q.isPending, error: q.data ? undefined : q.error, ...calls[i]! }));
}
const NONE: TicketInfo[] = [];

/** All lists that are in memory, with what they ask for. */
export function listsOf(client: QueryClient): { key: readonly unknown[]; asked: Asked; page: TicketPage }[] {
  return client.getQueriesData<TicketPage>({ queryKey: ["tickets", "list"] }).flatMap(([key, page]) => (page ? [{ key, asked: key[2] as Asked, page }] : []));
}
