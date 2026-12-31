import { createContext, useContext, useState, type ReactNode } from "react";
import { useLocation } from "react-router";
import { belowBase, useBase } from "../parts/base.ts";
import { useSetup } from "../parts/context.tsx";
import { useRead } from "../parts/data.ts";
import type { BoardSetup, TicketDetails } from "../api/tacktick.ts";

export interface OpenTicket { of: TicketDetails; setup: BoardSetup; fixed: boolean; details: boolean; onDetails: (open: boolean) => void }
const OpenTicketContext = createContext<OpenTicket | null>(null);
const TicketReadContext = createContext<{ read: ReturnType<typeof useRead<"tacktick.ticket.get">>; setup?: BoardSetup | null } | null>(null);
export const useTicketRead = () => useContext(TicketReadContext);
export const useOpenTicket = () => useContext(OpenTicketContext);

/** The ticket from the address, shared by the page, breadcrumb and details drawer. */
export function OpenTicketProvider({ children }: { children: ReactNode }) {
  const pathname = belowBase(useBase(), useLocation().pathname);
  const routeTicket = /^\/([a-z0-9]{2,5}-\d{1,9}|[0-9a-z]{26})\/?$/i.exec(pathname)?.[1];
  const queryTicket = new URLSearchParams(useLocation().search).get("ticket");
  const boardTodo = /^\/board\/[^/]+\/list\/?$/.test(pathname);
  const name = routeTicket ?? (boardTodo ? queryTicket ?? "" : "");
  const valid = /^([a-z0-9]{2,5}-\d{1,9}|[0-9a-z]{26})$/i.test(name);
  const read = useRead("ticket", "tacktick.ticket.get", { ticket: name }, valid);
  const setup = useSetup(read.data?.info.ticket.board_id);
  const [details, setDetails] = useState(true);
  const of = valid ? read.data : undefined;
  const value = of && setup ? { of, setup, fixed: setup.board.archived, details, onDetails: setDetails } : null;
  return <TicketReadContext value={{ read, setup }}><OpenTicketContext value={value}>{children}</OpenTicketContext></TicketReadContext>;
}

