import { useCallback, type ReactNode } from "react";
import { useParams } from "react-router";
import { useBeside } from "../parts/nav.ts";
import { Ticket } from "./Ticket.tsx";

/** The ticket that is open beside a list, if there is one. */
export function useDetail(): ReactNode {
  const { ticket, open } = useBeside();
  const close = useCallback(() => open(null), [open]);
  return ticket ? <Ticket name={ticket} onClose={close} /> : undefined;
}
/** `/TT-42` */
export function TicketPage() {
  return <Ticket name={useParams()["ticket"]!} />;
}
