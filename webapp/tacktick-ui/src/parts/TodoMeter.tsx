import { ContextMeter } from "@twodb/blocks";
import type { BoardSetup, ChecklistItemRow, TicketInfo } from "../api/tacktick.ts";
import { isClosed } from "../lib/words.ts";
import { nameOf, useChange } from "./change.ts";
import { useTacktick } from "./context.tsx";
import { useQuickAction } from "./data.ts";

/** A todo with checklist items shows their completion; ticking a partial ring completes all of them. */
export function TodoMeter({ of: t, setup, items }: { of: TicketInfo; setup: BoardSetup; items?: ChecklistItemRow[] }) {
  const { host } = useTacktick();
  const { finish } = useChange();
  const closed = isClosed(t.kind);
  const completed = items ? items.filter((item) => item.done).length : t.items_done;
  const count = items ? items.length : t.items;
  const save = useQuickAction(async (done: boolean) => {
    const checklist = items ?? (await host.call("tacktick.ticket.get", { ticket: t.ticket.id })).items;
    await Promise.all(checklist.filter((item) => item.done !== done).map((item) => host.call("tacktick.ticket.save_item", { item: { ...item, done }, remove: false })));
    await finish(t, setup, done);
  }, ["ticket", "tickets"]);
  return <ContextMeter
    variant="done"
    used={count ? completed : closed ? 1 : 0}
    limit={count || 1}
    label={`Done: ${nameOf(t)} ${t.ticket.title}`}
    unitLabel="complete"
    onDoneChange={setup.board.archived ? undefined : () => save.run(count ? completed !== count : !closed)}
  />;
}

