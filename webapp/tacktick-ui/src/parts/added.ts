import { useToasts } from "@twodb/app-kit";
import { useCallback } from "react";
import type { TicketInfo } from "../api/tacktick.ts";
import { nameOf } from "./change.ts";
import { useOpen } from "./nav.ts";

/** Says that a ticket was added, as it may be on another list than the one that is seen. */
export function useAdded() {
  const { toast } = useToasts();
  const open = useOpen();
  return useCallback((t: TicketInfo) => void toast(`${nameOf(t)} added: ${t.ticket.title}`, { action: { label: "Open", run: () => open(nameOf(t)), undoes: false }, for: 5000 }), [toast, open]);
}
