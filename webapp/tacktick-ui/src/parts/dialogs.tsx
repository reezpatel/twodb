import { AskDialog, messageOf } from "@twodb/app-kit";
import { Field, FormDialog, Select, Text } from "@twodb/blocks";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import type { TicketInfo } from "../api/tacktick.ts";
import { parts } from "../lib/tickets.ts";
import { nameOf } from "./change.ts";
import { useTacktick } from "./context.tsx";
import { useAction } from "./data.ts";
import { useBeside } from "./nav.ts";

type Open = { kind: "delete" | "board"; tickets: TicketInfo[]; done?: () => void };
interface Dialogs {
  /** Asks, and then deletes them. */
  remove: (tickets: TicketInfo[], done?: () => void) => void;
  toBoard: (tickets: TicketInfo[], done?: () => void) => void;
}
const Context = createContext<Dialogs>({ remove: () => {}, toBoard: () => {} });
export const useTicketDialogs = () => useContext(Context);

/** Dialogs that menus open. They stay when the row with the menu goes away. */
export function TicketDialogs({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<Open>();
  const value = useMemo<Dialogs>(() => ({ remove: (tickets, done) => setOpen({ kind: "delete", tickets, done }), toBoard: (tickets, done) => setOpen({ kind: "board", tickets, done }) }), []);
  return (
    <Context value={value}>
      {children}
      {open?.kind === "delete" ? <Delete {...open} onClose={() => setOpen(undefined)} /> : null}
      {open?.kind === "board" ? <ToBoard {...open} onClose={() => setOpen(undefined)} /> : null}
    </Context>
  );
}
const some = (all: TicketInfo[]) => (all.length === 1 ? `“${all[0]!.ticket.title}”` : `${all.length} tickets`);

function Delete({ tickets, done, onClose }: Omit<Open, "kind"> & { onClose: () => void }) {
  const { host } = useTacktick();
  const { ticket, open } = useBeside();
  return (
    <AskDialog
      title={`Delete ${tickets.length === 1 ? nameOf(tickets[0]!) : `${tickets.length} tickets`}?`}
      submit="Delete"
      areas={["tickets", "ticket"]}
      run={async () => {
        for (const p of parts(tickets)) await host.call("tacktick.ticket.delete", { tickets: p.map((t) => t.ticket.id) });
      }}
      leave={() => {
        if (tickets.some((t) => t.name === ticket || t.ticket.id === ticket)) open(null);
        done?.();
      }}
      onClose={onClose}
    >
      {some(tickets)} with comments and files. This cannot be undone. Archiving can.
    </AskDialog>
  );
}

function ToBoard({ tickets, done, onClose }: Omit<Open, "kind"> & { onClose: () => void }) {
  const { host, boards } = useTacktick();
  const { ticket, open } = useBeside();
  const others = boards.filter((b) => tickets.some((t) => t.ticket.board_id !== b.board.id));
  const [to, setTo] = useState(others[0]?.board.id as string | undefined);
  const move = useAction(
    async () => {
      let last: TicketInfo | undefined;
      for (const t of tickets) last = await host.call("tacktick.ticket.to_board", { ticket: t.ticket.id, board: to! });
      return last;
    },
    ["tickets", "ticket"],
    (last) => {
      // It has another name now.
      if (last && tickets.some((t) => t.name === ticket || t.ticket.id === ticket)) open(nameOf(last));
      onClose();
      done?.();
    },
  );
  return (
    <FormDialog open onOpenChange={onClose} title="Move to another board" submitLabel="Move" submitDisabled={!to} busy={move.isPending} error={move.error && messageOf(move.error)} onSubmit={() => move.mutate()}>
      <Text variant="muted">{some(tickets)} {tickets.length === 1 ? "gets" : "get"} a new number there. Status, type, labels and fields that the board does not have are left out.</Text>
      {others.length ? (
        <Field label="Board">
          <Select value={to} onValueChange={setTo} searchable={others.length > 8} options={others.map((b) => ({ value: b.board.id, label: `${b.board.name} (${b.board.prefix})` }))} />
        </Field>
      ) : (
        <Text>There is no other board in the selected spaces.</Text>
      )}
    </FormDialog>
  );
}
