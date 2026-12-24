import { Avatar, ColorDot, ColorIcon, Mark, Tag, type MultiOption, type SelectOption } from "@twodb/blocks";
import {
  Bug, CalendarDays, CircleDashed, FileText, FlaskConical, GitBranch, Hammer, Lightbulb, ListChecks, MessageSquare, OctagonAlert, Paperclip, Repeat, ScrollText, ShieldAlert, SignalHigh, SignalLow, SignalMedium, Sparkles, SquareCheck, TriangleAlert, Wrench,
} from "lucide-react";
import type { ReactNode } from "react";
import type { BoardSetup, TicketInfo, TicketTypeRow } from "../api/tacktick.ts";
import { isLate } from "../lib/days.ts";
import { PRIORITIES, PRIORITY_NAMES, showMinutes, SIZES } from "../lib/words.ts";
import { useTacktick } from "./context.tsx";

/** The icons that a type can have, by their names in Lucide. */
export const ICONS: Record<string, { name: string; icon: ReactNode }> = {
  "square-check": { name: "Check", icon: <SquareCheck /> },
  bug: { name: "Bug", icon: <Bug /> },
  sparkles: { name: "Sparkles", icon: <Sparkles /> },
  lightbulb: { name: "Idea", icon: <Lightbulb /> },
  wrench: { name: "Wrench", icon: <Wrench /> },
  hammer: { name: "Hammer", icon: <Hammer /> },
  "flask-conical": { name: "Test", icon: <FlaskConical /> },
  "file-text": { name: "Document", icon: <FileText /> },
  "shield-alert": { name: "Safety", icon: <ShieldAlert /> },
  "scroll-text": { name: "Story", icon: <ScrollText /> },
};
export const typeIcon = (t: Pick<TicketTypeRow, "icon" | "color">) => <ColorIcon color={t.color}>{ICONS[t.icon]?.icon ?? <SquareCheck />}</ColorIcon>;

const signals: Record<string, ReactNode> = { low: <SignalLow />, medium: <SignalMedium />, high: <SignalHigh />, urgent: <TriangleAlert /> };
export const priorityIcon = (p: string | null) => signals[p ?? ""] ?? <CircleDashed />;

// What can be chosen, for lists and filters.
export const statusOptions = (b: BoardSetup): SelectOption[] => b.statuses.map((s) => ({ value: s.id, label: s.name, icon: <ColorDot color={s.color} /> }));
export const labelOptions = (b: BoardSetup): MultiOption[] => b.labels.map((l) => ({ value: l.id, label: l.name, icon: <ColorDot color={l.color} /> }));
export const typeOptions = (b: BoardSetup): SelectOption[] => b.types.map((t) => ({ value: t.id, label: t.name, icon: typeIcon(t) }));
export const priorityOptions: SelectOption[] = [...PRIORITIES].reverse().map((p) => ({ value: p, label: PRIORITY_NAMES[p], icon: priorityIcon(p) }));
export const sizeOptions: SelectOption[] = SIZES.map((s) => ({ value: s, label: s.toUpperCase() }));
export function usePeople(): SelectOption[] {
  const { people, me } = useTacktick();
  return people.filter((p) => !p.disabled).map((p) => ({ value: p.user, label: p.user === me.user ? `${p.name} (me)` : p.name, icon: <Avatar size="xs" name={p.name} /> }));
}

/** When it is due, in red if that has passed. */
export function Due({ of: t }: { of: TicketInfo }) {
  const { today, day } = useTacktick();
  const { due_on: on, due_time: time, repeats } = t.ticket;
  if (!on) return null;
  const late = isLate(t, today);
  return (
    <Mark icon={repeats ? <Repeat /> : <CalendarDays />} label={late ? "Overdue since" : repeats ? "Repeats, due" : "Due"} tone={late ? "danger" : "normal"}>
      {day(on)}
      {time ? ` ${time}` : ""}
    </Mark>
  );
}
export function Marks({ of: t, setup }: { of: TicketInfo; setup?: BoardSetup | null }) {
  const row = t.ticket;
  const board = setup?.board;
  return (
    <>
      {t.blocked ? (
        <Mark icon={<OctagonAlert />} label="Blocked" tone="danger">
          Blocked
        </Mark>
      ) : null}
      {row.priority ? <Mark icon={priorityIcon(row.priority)} label={`Priority: ${PRIORITY_NAMES[row.priority]}`} tone={row.priority === "urgent" ? "danger" : row.priority === "high" ? "warning" : "normal"} /> : null}
      {board?.points && row.points !== null ? <Mark icon={null} label="Points">{row.points}</Mark> : null}
      {board?.times && row.minutes !== null ? <Mark icon={null} label="Time">{showMinutes(row.minutes)}</Mark> : null}
      {board?.sizes && row.size ? <Mark icon={null} label="Size">{row.size.toUpperCase()}</Mark> : null}
      {t.subtickets ? <Mark icon={<GitBranch />} label="Sub-tickets">{`${t.subtickets_done}/${t.subtickets}`}</Mark> : null}
      {t.items ? <Mark icon={<ListChecks />} label="Checklist">{`${t.items_done}/${t.items}`}</Mark> : null}
      {t.comments ? <Mark icon={<MessageSquare />} label="Comments">{t.comments}</Mark> : null}
      {t.files ? <Mark icon={<Paperclip />} label="Files">{t.files}</Mark> : null}
    </>
  );
}
export function Labels({ of: t, setup }: { of: TicketInfo; setup?: BoardSetup | null }) {
  const all = setup?.labels.filter((l) => t.labels.includes(l.id)) ?? [];
  return all.length ? all.map((l) => <Tag key={l.id} color={l.color}>{l.name}</Tag>) : null;
}
export function Who({ of: t }: { of: TicketInfo }) {
  const { nameOf } = useTacktick();
  return t.ticket.assignee_id ? <Avatar size="xs" name={nameOf(t.ticket.assignee_id)} /> : null;
}
