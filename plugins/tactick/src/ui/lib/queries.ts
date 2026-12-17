import { useMutation, useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { get, post, qs } from "./api";
import { useTactickHost } from "./host";
import type * as T from "./types";

/** One query namespace means any successful write refreshes board counts and ticket data. */
export const K = {
  boards: (spaceId?: string) => ["tactick", "boards", spaceId ?? "all"] as const,
  board: (prefix: string) => ["tactick", "board", prefix] as const,
  config: (prefix: string) => ["tactick", "config", prefix] as const,
  tickets: (prefix: string, params: unknown) => ["tactick", "tickets", prefix, params] as const,
  smart: (smart: T.SmartList, spaceIds?: string[]) => ["tactick", "smart", smart, spaceIds ?? []] as const,
  calendar: (from: string, to: string, spaceIds?: string[]) => ["tactick", "calendar", from, to, spaceIds ?? []] as const,
  habits: ["tactick", "habits"] as const,
  defaults: ["tactick", "defaults"] as const,
  ticket: (ident: string) => ["tactick", "ticket", ident] as const,
  activity: (ident: string) => ["tactick", "activity", ident] as const,
};

export const useSpaces = () => {
  const host = useTactickHost();
  return useQuery({ queryKey: ["tactick", "spaces"], queryFn: () => host.listSpaces(), staleTime: 60_000 });
};
export const useMembersQuery = () => {
  const host = useTactickHost();
  return useQuery({ queryKey: ["tactick", "members"], queryFn: () => host.listMembers(), staleTime: 60_000 });
};
export const useBoards = (spaceId?: string) => useQuery({ queryKey: K.boards(spaceId), queryFn: () => get<T.Board[]>(`/boards${qs({ spaceId })}`) });
export const useBoard = (prefix: string) => useQuery({ queryKey: K.board(prefix), queryFn: () => get<T.Board>(`/boards/${prefix}`) });
export const useConfig = (prefix: string) => useQuery({ queryKey: K.config(prefix), queryFn: () => get<T.BoardConfig>(`/boards/${prefix}/config`) });

export interface TicketQuery extends T.TicketFilters {
  sort?: string;
  dir?: "asc" | "desc";
  limit?: number;
}
export const useTickets = (prefix: string, q: TicketQuery) =>
  useQuery({
    queryKey: K.tickets(prefix, q),
    queryFn: () => get<{ items: T.Ticket[]; total: number }>(`/boards/${prefix}/tickets${qs({ ...q, limit: q.limit ?? 1000 })}`),
    placeholderData: keepPreviousData,
  });
export const useTicket = (ident: string) => useQuery({ queryKey: K.ticket(ident), queryFn: () => get<T.TicketDetail>(`/tickets/${ident}`) });
export const useSmartTickets = (smart: T.SmartList, spaceIds?: string[]) =>
  useQuery({ queryKey: K.smart(smart, spaceIds), queryFn: () => get<T.SmartListResult>(`/smart-tickets${qs({ smart, spaceIds: spaceIds?.join(",") })}`) });
export const useCalendar = (from: string, to: string, spaceIds?: string[]) =>
  useQuery({ queryKey: K.calendar(from, to, spaceIds), queryFn: () => get<T.CrossBoardTicket[]>(`/calendar${qs({ from, to, spaceIds: spaceIds?.join(",") })}`) });
export const useHabits = () => useQuery({ queryKey: K.habits, queryFn: () => get<T.Habit[]>("/habits") });
export const useSpaceDefaults = () => useQuery({ queryKey: K.defaults, queryFn: () => get<T.SpaceDefaultBoard[]>("/space-defaults") });
export const completeTicket = (ticketId: string, done: boolean) => post<{ ticket: T.CrossBoardTicket; spawned: T.CrossBoardTicket | null }>(`/tickets/${ticketId}/complete`, { done });
export const useActivity = (ident: string) => useQuery({ queryKey: K.activity(ident), queryFn: () => get<T.Activity[]>(`/tickets/${ident}/activity`) });

export function useApiMutation<V, R = unknown>(fn: (v: V) => Promise<R>, opts?: { onSuccess?: (r: R, v: V) => void; invalidate?: boolean }) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r, v) => {
      if (opts?.invalidate !== false) void qc.invalidateQueries({ queryKey: ["tactick"] });
      opts?.onSuccess?.(r, v);
    },
  });
}
