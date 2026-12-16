import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router";
import { patch } from "../../lib/api";
import { useApiMutation, useTickets, type TicketQuery } from "../../lib/queries";
import { useBoardCtx } from "../../lib/board-context";
import type { GroupBy, Layout, Ticket, TicketFilters } from "../../lib/types";

export const FILTER_PARAMS = {
  status: "statusId",
  category: "statusCategory",
  assignee: "assigneeUserId",
  priority: "priority",
  type: "typeId",
  label: "labelId",
  q: "q",
  dueBefore: "dueBefore",
  dueAfter: "dueAfter",
} as const satisfies Record<string, keyof TicketFilters>;
export const FILTER_KEYS = [...Object.keys(FILTER_PARAMS), "archived", "subtasks"];
export interface TicketsPageState {
  layout: Layout;
  group: GroupBy | null;
  sort: string;
  dir: "asc" | "desc";
  filters: TicketFilters;
  activeFilterCount: number;
}

/** URL parameters are the only filter state: links are shareable and back-button friendly. */
export function useTicketsPage() {
  const { board } = useBoardCtx();
  const [sp, setSp] = useSearchParams();
  const state = useMemo<TicketsPageState>(() => {
    const filters: TicketFilters = { parentId: sp.get("subtasks") === "1" ? undefined : "none" };
    for (const [param, key] of Object.entries(FILTER_PARAMS)) {
      const v = sp.get(param);
      if (v) (filters as Record<string, unknown>)[key] = v;
    }
    if (sp.get("archived") === "1") filters.archived = true;
    const layout = (["table", "board", "timeline"].includes(sp.get("layout") ?? "") ? sp.get("layout") : "table") as Layout;
    const groupParam = sp.get("group");
    const group = ["status", "assignee", "priority", "type"].includes(groupParam ?? "")
      ? (groupParam as GroupBy)
      : layout === "table" && groupParam !== "none"
        ? "status"
        : null;
    return {
      layout,
      filters,
      group,
      sort: sp.get("sort") || "position",
      dir: sp.get("dir") === "desc" ? "desc" : "asc",
      activeFilterCount: FILTER_KEYS.filter((k) => sp.get(k)).length,
    };
  }, [sp]);
  const update = useCallback(
    (changes: Record<string, string | null>) => {
      setSp(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(changes)) v === null || v === "" ? next.delete(k) : next.set(k, v);
          return next;
        },
        { replace: true },
      );
    },
    [setSp],
  );
  const query: TicketQuery = { ...state.filters, sort: state.layout === "board" ? "position" : state.sort, dir: state.layout === "board" ? "asc" : state.dir };
  const tickets = useTickets(board.prefix, query);
  const clearFilters = () => update(Object.fromEntries(FILTER_KEYS.map((k) => [k, null])));
  const patchTicket = useApiMutation(({ id, ...body }: { id: string } & Record<string, unknown>) => patch<Ticket>(`/tickets/${id}`, body));
  return { board, state, update, tickets, clearFilters, patchTicket };
}
