import { Chip, TaskCardPriority, TaskRow } from "@twodb/blocks";
import type { TicketInfo } from "../api/tacktick.ts";
import { isClosed, PRIORITY_NAMES } from "../lib/words.ts";
import { nameOf } from "./change.ts";

/** Compact task sub-ticket: priority, key, title and status, without todo controls. */
export function SubTicketRow({ of: t, onOpen }: { of: TicketInfo; onOpen: () => void }) {
  const priority = t.ticket.priority && t.ticket.priority in PRIORITY_NAMES ? t.ticket.priority as "low" | "medium" | "high" | "urgent" : "none";
  return <TaskRow
    variant="plain"
    title={t.ticket.title}
    name={nameOf(t)}
    done={isClosed(t.kind)}
    onDone={false}
    icon={<TaskCardPriority level={priority} aria-label={priority === "none" ? "No priority" : `Priority: ${PRIORITY_NAMES[priority]}`} />}
    end={<Chip readOnly size="xs" tone={isClosed(t.kind) ? "success" : "neutral"} dot>{t.status}</Chip>}
    onOpen={onOpen}
  />;
}

