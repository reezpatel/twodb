import type { BoardConfig, Priority, Ticket } from "./types";
import { parseQuickAdd, type ParsedQuickAdd } from "./quick-add";
import { post } from "./api";
import { ensureLabel } from "./labels";
import { toIsoDate } from "./format";

export interface ParsedTodo extends Omit<ParsedQuickAdd, "priority"> {
  priority: Priority | null;
  dueDate: string | null;
}
export function parseTodo(raw: string): ParsedTodo {
  const parsed = parseQuickAdd(raw);
  return { ...parsed, priority: parsed.priority === "none" ? null : parsed.priority, dueDate: parsed.startAt ? toIsoDate(new Date(parsed.startAt)) : null };
}
export async function createTodo(boardPrefix: string, config: BoardConfig, raw: string, parentId?: string): Promise<Ticket> {
  const parsed = parseTodo(raw);
  if (!parsed.title) throw new Error("Enter a ticket title");
  const labelIds = await Promise.all(parsed.tags.map((name) => ensureLabel(boardPrefix, config.labels, name)));
  return post<Ticket>(`/boards/${boardPrefix}/tickets`, {
    title: parsed.title,
    priority: parsed.priority,
    startDate: parsed.dueDate,
    dueDate: parsed.dueDate,
    recurrenceRule: parsed.recurrenceRule,
    parentId: parentId ?? undefined,
    labelIds,
  });
}
