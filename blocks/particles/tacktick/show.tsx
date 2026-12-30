import { AlertCircle, ArrowUp, Bug, CalendarDays, CheckSquare2, Circle, Clock3, FileText, Flag, Inbox, Link2, ListChecks, LoaderCircle, MessageSquare, Paperclip, Plus, Repeat2, RotateCcw, Search, Sparkles, SquareCheckBig, UserRound } from "lucide-react";
import { useState } from "react";
import { Alert, Avatar, BoardCard, Button, Chip, ChipsInput, EmptyState, Mark, Skeleton, Stack, Tag, TaskRow, Text, type UnderstoodChip } from "../../src";
import { board, labelColors, person, status, TODAY } from "./mock";
import type { ScreenProps, Ticket } from "./types";

export function TypeIcon({ ticket }: { ticket: Ticket }) {
  const Icon = ticket.type === "Bug" ? Bug : ticket.type === "Design" ? Sparkles : ticket.type === "Research" ? Search : ticket.type === "Documentation" ? FileText : ticket.type === "Todo" ? CheckSquare2 : SquareCheckBig;
  return <span title={ticket.type} className="flex items-center gap-1 typ-caption"><Icon className="size-3.5" aria-hidden /><span className="sr-only">{ticket.type}</span></span>;
}

export function PriorityIcon({ priority }: { priority: Ticket["priority"] }) {
  if (!priority) return null;
  const urgent = priority === "urgent";
  return <span title={`${priority} priority`} className={urgent ? "typ-danger" : priority === "high" ? "typ-warning" : "typ-hint"}><Flag className="size-3.5" aria-hidden /><span className="sr-only">{priority} priority</span></span>;
}

export function Labels({ ticket }: { ticket: Ticket }) {
  return <>{ticket.labels.map((label) => <Tag key={label} color={labelColors[label]}>{label}</Tag>)}</>;
}

export function Due({ ticket }: { ticket: Ticket }) {
  if (!ticket.due) return null;
  const late = !ticket.done && ticket.due < TODAY;
  const day = ticket.due === TODAY ? "Today" : ticket.due === "2026-12-29" ? "Tomorrow" : new Date(`${ticket.due}T12:00:00Z`).toLocaleDateString("en", { day: "numeric", month: "short", timeZone: "UTC" });
  return <span className={`inline-flex items-center gap-1 ${late ? "typ-danger" : ticket.due === TODAY ? "typ-warning" : "typ-caption"}`}><CalendarDays aria-hidden />{late ? "Yesterday" : day}{ticket.time ? ` · ${ticket.time}` : ""}</span>;
}

export function Marks({ ticket }: { ticket: Ticket }) {
  return <>
    <PriorityIcon priority={ticket.priority} />
    {ticket.repeating ? <Mark icon={<Repeat2 />} label={ticket.repeating} /> : null}
    {ticket.blocked ? <Mark icon={<Link2 />} label={`Blocked by ${ticket.blocked}`} tone="danger">{ticket.blocked}</Mark> : null}
    {ticket.subtasks ? <Mark icon={<ListChecks />} label="Sub-tickets done">{ticket.subtasksDone}/{ticket.subtasks}</Mark> : null}
    {ticket.checklist ? <Mark icon={<CheckSquare2 />} label="Checklist done">{ticket.checklistDone}/{ticket.checklist}</Mark> : null}
    {ticket.comments ? <Mark icon={<MessageSquare />} label="Comments">{ticket.comments}</Mark> : null}
    {ticket.attachments ? <Mark icon={<Paperclip />} label="Attachments">{ticket.attachments}</Mark> : null}
  </>;
}

export function TicketLine({ ticket, selected, selecting, onSelect, onOpen, onDone, showBoard }: { ticket: Ticket; selected?: boolean; selecting?: boolean; onSelect?: () => void; onOpen: () => void; onDone: () => void; showBoard?: boolean }) {
  return <TaskRow
    title={ticket.title}
    name={`${board(ticket.board).prefix}-${ticket.number}`}
    icon={<TypeIcon ticket={ticket} />}
    done={ticket.done}
    onDone={onDone}
    onSelect={selecting || selected ? () => onSelect?.() : undefined}
    selected={selected}
    state={<Chip readOnly size="xs" tone={ticket.done ? "success" : "neutral"} dot>{status(ticket.status).name}</Chip>}
    tags={<Labels ticket={ticket} />}
    marks={<><Marks ticket={ticket} />{showBoard ? <Mark icon={<Circle />} label="Board">{board(ticket.board).name}</Mark> : null}</>}
    when={<Due ticket={ticket} />}
    end={<Avatar name={person(ticket.assignee)} size="xs" title={person(ticket.assignee)} />}
    onOpen={onOpen}
  />;
}

export function TicketCard({ ticket, onOpen }: { ticket: Ticket; onOpen: () => void }) {
  return <BoardCard
    title={ticket.title}
    name={`${board(ticket.board).prefix}-${ticket.number}`}
    icon={<TypeIcon ticket={ticket} />}
    done={ticket.done}
    tags={<Labels ticket={ticket} />}
    marks={<Marks ticket={ticket} />}
    end={<Avatar name={person(ticket.assignee)} size="xs" title={person(ticket.assignee)} />}
    onOpen={onOpen}
  />;
}

export function Loading({ label = "Loading tickets" }: { label?: string }) {
  return <Stack gap="lg" padding="lg" role="status"><Stack direction="row" align="center" gap="sm"><LoaderCircle className="animate-spin" /><Text variant="muted">{label}…</Text></Stack><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-4/5" /><Skeleton className="h-40 w-full" /></Stack>;
}

export function LoadState({ state, emptyTitle = "Nothing here", emptyText, action }: { state: string | null; emptyTitle?: string; emptyText?: string; action?: React.ReactNode }) {
  if (state === "loading") return <Loading />;
  if (state === "error") return <Stack padding="lg"><Alert tone="danger" icon title="Tacktick could not load this screen" action={{ label: "Try again", onClick: () => window.location.reload() }}>Your tickets are unchanged. Check your connection and try again.</Alert></Stack>;
  if (state === "empty") return <EmptyState size="fill" icon={<Inbox />} title={emptyTitle} description={emptyText ?? "When something belongs here, it will appear in this list."} action={action} />;
  return null;
}

export function OfflineNotice({ toast }: { toast: ScreenProps["toast"] }) {
  return <Alert tone="warning" layout="banner" icon title="You are offline">Changes are saved on this device and will sync when you reconnect. <Button variant="quiet" size="compact" onClick={() => toast("The preview is already using local mock data.", "info")}>Details</Button></Alert>;
}

export function ErrorNotice() {
  return <Alert tone="danger" layout="banner" icon title="This change could not be saved">The last saved version is shown. Your edits are still here.</Alert>;
}

export function EmptyList({ title = "Nothing is due here", text = "Enjoy the clear list, or add what you want to do next.", action }: { title?: string; text?: string; action?: React.ReactNode }) {
  return <EmptyState size="fill" icon={<CheckSquare2 />} title={title} description={text} action={action} />;
}

const parsedChips: UnderstoodChip[] = [
  { id: "day", kind: "Due", label: "Tomorrow", icon: <CalendarDays /> },
  { id: "time", kind: "Time", label: "17:00", icon: <Clock3 /> },
  { id: "priority", kind: "Priority", label: "High", icon: <ArrowUp /> },
  { id: "label", kind: "Label", label: "design", icon: <Sparkles /> },
  { id: "assignee", kind: "Assignee", label: "Asha Rao", icon: <UserRound /> },
  { id: "repeat", kind: "Repeats", label: "Every week", icon: <Repeat2 /> },
];

/** The one-line composer understood dates, people and repeats before saving. */
export function QuickAdd({ expanded = false, filled = false, error = false, onDone }: { expanded?: boolean; filled?: boolean; error?: boolean; onDone: () => void }) {
  const [text, setText] = useState(filled ? "Review launch prototype tomorrow 5pm !high #design @asha every week" : "");
  const hasText = text.trim().length > 0;
  return <Stack gap="sm">
    <ChipsInput
      label="New ticket"
      placeholder="Pay rent tomorrow 5pm !high #home every month"
      size={expanded ? "lg" : "md"}
      autoFocus={expanded}
      startIcon={<Plus />}
      value={text}
      onChange={setText}
      chips={hasText ? parsedChips : []}
      onChip={() => setText("Review launch prototype ")}
      onSubmit={onDone}
      action={<Button size={expanded ? "lg" : "md"} onClick={onDone} disabled={!hasText}>Add ticket</Button>}
    />
    {error ? <Text variant="danger" role="alert">The server cannot be reached. Your draft is safe; try again without adding it twice.</Text> : expanded ? <Text variant="hint">One line is enough. Select an understood chip to turn it back into text.</Text> : null}
  </Stack>;
}

export function RetryButton() {
  return <Button onClick={() => window.location.reload()}><RotateCcw /> Try again</Button>;
}

export const WarningIcon = AlertCircle;
