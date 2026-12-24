import { useSettled } from "@twodb/app-kit";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Input, OpenRow, OpenRows, Text } from "@twodb/blocks";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useState } from "react";
import type { Filter, TicketInfo } from "../api/tacktick.ts";
import { nameOf } from "./change.ts";
import { useHost } from "./data.ts";
import { Failed } from "./Failed.tsx";

export const NO_FILTER: Filter = { archived: false, assignee: [], due_first: null, due_last: null, kinds: [], labels: [], parent: null, priority: [], sizes: [], status: [], text: null, types: [] };

/** Finds a ticket by its number or words. */
export function PickTicket({ title, about, board, fits = () => true, onPick, onClose }: { title: string; about: string; board?: string; fits?: (t: TicketInfo) => boolean; onPick: (t: TicketInfo) => void; onClose: () => void }) {
  const host = useHost();
  const [text, setText] = useState("");
  const words = useSettled(text.trim(), 250);
  const found = useQuery({
    queryKey: ["tickets", "pick", board, words],
    queryFn: () => host.call("tacktick.ticket.list", { board: board ?? null, filter: { ...NO_FILTER, text: words || null }, sort: "edited", count: 30 }),
    placeholderData: keepPreviousData,
  });
  const tickets = (found.data?.tickets ?? []).filter(fits);
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent scroll="body">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{about}</DialogDescription>
        </DialogHeader>
        <Input type="search" aria-label="Number or words" placeholder="Number or words" autoFocus startIcon={<Search />} value={text} onChange={(e) => setText(e.target.value)} />
        {found.error && !found.data ? (
          <Failed of={found} />
        ) : tickets.length ? (
          <OpenRows label="Tickets">
            {tickets.map((t) => (
              <OpenRow
                key={t.ticket.id}
                title={t.ticket.title}
                description={`${nameOf(t)} · ${t.status}`}
                onOpen={() => {
                  onClose();
                  onPick(t);
                }}
              />
            ))}
          </OpenRows>
        ) : (
          <Text variant="muted">{found.isPending ? "Loading…" : "No ticket fits."}</Text>
        )}
      </DialogContent>
    </Dialog>
  );
}
