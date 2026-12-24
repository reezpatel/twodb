import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { messageOf, useToasts } from "@twodb/app-kit";
import { useMemo, useRef } from "react";
import type { BoardSetup, StatusRow, TicketDetails, TicketInfo, Values } from "../api/tacktick.ts";
import { fits } from "../lib/filter.ts";
import { after, doneStatus, firstStatus, parts, placed, values } from "../lib/tickets.ts";
import { isClosed } from "../lib/words.ts";
import { changed, useHost } from "./data.ts";
import { listsOf } from "./lists.ts";

export const nameOf = (t: TicketInfo) => t.name ?? t.ticket.id;
/** Changes that are on their way. What is read meanwhile may not know them yet. */
let running = 0;
export const isChanging = () => running > 0;

/** Shows the new ticket everywhere: in lists it still belongs to, and in those that are open beside others. */
function show(client: QueryClient, t: TicketInfo, place?: { behind: string | null }) {
  for (const { key, asked, page } of listsOf(client)) {
    const here = page.tickets.some((x) => x.ticket.id === t.ticket.id);
    const belongs = "smart" in asked ? here && (asked.smart === "closed") === isClosed(t.kind) && !t.ticket.archived : fits({ ...t, name: null, ticket: { ...t.ticket } }, { ...asked.filter, text: null }) && (!asked.board || asked.board === t.ticket.board_id);
    let tickets = page.tickets;
    if (here && !belongs) tickets = tickets.filter((x) => x.ticket.id !== t.ticket.id);
    else if (belongs && place && "sort" in asked && asked.sort === "place" && (place.behind === null || tickets.some((x) => x.ticket.id === place.behind))) tickets = placed(tickets, t, place.behind);
    else if (here) tickets = tickets.map((x) => (x.ticket.id === t.ticket.id ? t : x));
    // Its place there is only known to the server. Until it has answered, it is the last one.
    else if (belongs && place) tickets = [...tickets, t];
    if (tickets !== page.tickets) client.setQueryData(key, { ...page, tickets });
  }
  const swap = (all: TicketInfo[]) => (all.some((x) => x.ticket.id === t.ticket.id) ? all.map((x) => (x.ticket.id === t.ticket.id ? t : x)) : all);
  client.setQueriesData<TicketInfo[]>({ queryKey: ["tickets", "tacktick.ticket.between"] }, (all) => all && swap(all));
  client.setQueriesData<TicketDetails>({ queryKey: ["ticket", "tacktick.ticket.get"] }, (d) => d && { ...d, info: d.info.ticket.id === t.ticket.id ? t : d.info, parent: d.parent && swap([d.parent])[0]!, subtickets: swap(d.subtickets), links: d.links.map((l) => ({ ...l, ticket: swap([l.ticket])[0]! })) });
}

export interface Changes {
  /** Several can be changed at once. Status, labels and so on are given by their ids. */
  change: (tickets: TicketInfo[], values: Partial<Values>, more?: { title?: string; archived?: boolean; setup?: BoardSetup; done?: string; undo?: Partial<Values> & { archived?: boolean } }) => Promise<boolean>;
  /** To a status, behind another ticket or before all others. With itself as `behind`, only the status changes. */
  place: (t: TicketInfo, status: StatusRow, behind: string | null) => Promise<boolean>;
  /** Something else of a ticket, such as its checklist. `shown` is what the open ticket looks like then. */
  edit: (t: TicketInfo, shown: (d: TicketDetails) => TicketDetails, work: () => Promise<unknown>) => Promise<boolean>;
  /** Done, or open again. */
  finish: (t: TicketInfo, setup: BoardSetup, done: boolean) => Promise<boolean>;
}

/** Changes of tickets are shown at once, and taken back if the server refuses them. */
export function useChange(): Changes {
  const host = useHost();
  const client = useQueryClient();
  const { toast } = useToasts();
  const say = useRef(toast);
  say.current = toast;
  return useMemo(() => {
    const run = async (shown: () => void, work: () => Promise<unknown>): Promise<boolean> => {
      running++;
      // What is being read now would show the old ticket again.
      await Promise.all(["tickets", "ticket"].map((a) => client.cancelQueries({ queryKey: [a] })));
      shown();
      let ok = true;
      try {
        await work();
      } catch (e) {
        ok = false;
        say.current(messageOf(e), { tone: "error" });
      }
      running--;
      // Also after a problem: this shows what is true.
      if (!running) void changed(client, "tickets", "ticket");
      return ok;
    };
    const change: Changes["change"] = async (tickets, v, { title, archived, setup, done, undo } = {}) => {
      const all = values(v);
      const ok = await run(
        () => tickets.forEach((t) => show(client, after(t, all, setup, { ...(title === undefined ? {} : { title }), ...(archived === undefined ? {} : { archived }) }))),
        async () => {
          for (const some of parts(tickets)) await host.call("tacktick.ticket.change", { tickets: some.map((t) => t.ticket.id), title: title ?? null, values: all, archived: archived ?? null });
        },
      );
      if (ok && done) say.current(done, undo ? { action: { label: "Undo", run: () => void change(tickets, { ...undo }, { archived: undo.archived, setup }) } } : undefined);
      return ok;
    };
    const place: Changes["place"] = (t, status, behind) =>
      run(
        () => show(client, after(t, values({ status: status.id }), { statuses: [status] } as BoardSetup), { behind }),
        () => host.call("tacktick.ticket.place", { ticket: t.ticket.id, status: status.id, behind }),
      );
    const edit: Changes["edit"] = (t, shown, work) => run(() => client.setQueriesData<TicketDetails>({ queryKey: ["ticket", "tacktick.ticket.get"] }, (d) => (d?.info.ticket.id === t.ticket.id ? shown(d) : d)), work);
    const finish: Changes["finish"] = async (t, setup, done) => {
      const status = (done ? doneStatus : firstStatus)(setup.statuses);
      if (!status) {
        say.current(done ? "This board has no status that means done." : "This board has no open status.", { tone: "error" });
        return false;
      }
      const next = done && t.ticket.repeats ? "Done. It repeats, so the next one is there now." : undefined;
      return change([t], { status: status.id }, { setup, done: next ?? (done ? `Done: ${t.ticket.title}` : undefined), undo: next ? undefined : { status: t.ticket.status_id } });
    };
    return { change, place, edit, finish };
  }, [host, client]);
}
