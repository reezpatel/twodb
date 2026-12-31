import { useCallback } from "react";
import { useLocation, useNavigate as useRouterNavigate, useSearchParams, type NavigateOptions } from "react-router";
import type { TicketInfo } from "../api/tacktick.ts";
import { atBase, belowBase, useBase } from "./base.ts";
import { nameOf } from "./change.ts";

/** Navigates with paths below Tacktick, in the standalone website or in the hub. */
export function useGo() {
  const base = useBase();
  const navigate = useRouterNavigate();
  return useCallback((path: string, options?: NavigateOptions) => navigate(atBase(base, path), options), [base, navigate]);
}

/** Which ticket is open beside a list, by its name, and how to open and close one. */
export function useBeside() {
  const [query, setQuery] = useSearchParams();
  const open = useCallback((name: string | null) => setQuery((q) => {
    const next = new URLSearchParams(q);
    if (name) next.set("ticket", name);
    else next.delete("ticket");
    return next;
  }), [setQuery]);
  return { ticket: query.get("ticket"), open, openTicket: useCallback((t: TicketInfo) => open(nameOf(t)), [open]) };
}
/** Opens a ticket: beside a todo list if there is one, otherwise as a full page. */
export function useOpen() {
  const navigate = useGo();
  const base = useBase();
  const pathname = belowBase(base, useLocation().pathname);
  const { open } = useBeside();
  const todo = /^\/board\/[^/]+\/list\/?$/.test(pathname);
  return useCallback((name: string) => (todo ? open(name) : void navigate("/" + name)), [todo, open, navigate]);
}
