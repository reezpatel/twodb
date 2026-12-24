import { useCallback } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import type { TicketInfo } from "../api/tacktick.ts";
import { nameOf } from "./change.ts";

/** Which ticket is open beside the list, by its name, and how to open and close one. */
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
/** Opens a ticket: beside the list if there is one, otherwise instead of this page. */
export function useOpen() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { open } = useBeside();
  const list = /^\/(today|tomorrow|week|month|open|mine|closed|calendar|search|notices|board\/[^/]+(\/(list|columns|calendar|timeline))?)\/?$/.test(pathname);
  return useCallback((name: string) => (list ? open(name) : void navigate("/" + name)), [list, open, navigate]);
}
