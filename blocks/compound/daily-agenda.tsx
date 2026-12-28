import * as React from "react";
import { Check, MapPin, Video, X } from "lucide-react";
import { Avatar } from "../src/avatar";
import { Badge } from "../src/badge";
import { Button } from "../src/button";
import { CardHeader } from "../src/card";
import { Separator } from "../src/primitives";
import { cn } from "../src/utils";

export type DailyAgendaResponse = "accepted" | "declined";
export interface DailyAgendaGuest { name: string; src?: string }
export interface DailyAgendaEvent {
  id: string;
  title: string;
  /** Minutes since midnight. */
  start: number;
  end: number;
  where: string;
  video?: boolean;
  guests?: (string | DailyAgendaGuest)[];
  /** Show an RSVP decision. Upcoming events only. */
  invite?: boolean;
}
export interface DailyAgendaDay {
  key: string;
  label: string;
  /** Full, accessible date shown in the header. */
  date: string;
  /** Minutes since midnight, supplied by the caller. */
  now: number;
  events: DailyAgendaEvent[];
}

export interface DailyAgendaProps extends Omit<React.ComponentProps<"section">, "title"> {
  days: DailyAgendaDay[];
  title?: React.ReactNode;
  day?: string;
  defaultDay?: string;
  onDayChange?: (day: string) => void;
  onEventOpen?: (event: DailyAgendaEvent, day: DailyAgendaDay) => void;
  responses?: Record<string, DailyAgendaResponse>;
  onResponse?: (event: DailyAgendaEvent, response: DailyAgendaResponse | null, day: DailyAgendaDay) => void;
  joined?: string[];
  onJoin?: (event: DailyAgendaEvent, joined: boolean, day: DailyAgendaDay) => void;
  formatTime?: (minutes: number) => string;
  emptyText?: React.ReactNode;
}

export function formatAgendaTime(minutes: number): string {
  const normalized = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hours = Math.floor(normalized / 60);
  return `${hours % 12 || 12}:${String(normalized % 60).padStart(2, "0")} ${hours >= 12 ? "PM" : "AM"}`;
}

/** A daily schedule with a time divider, guests, live calls, and invitations. */
export function DailyAgenda({ days, title = "Agenda", day: controlledDay, defaultDay, onDayChange, onEventOpen, responses = {}, onResponse, joined = [], onJoin, formatTime = formatAgendaTime, emptyText = "Nothing scheduled", className, ...props }: DailyAgendaProps) {
  const [internalDay, setInternalDay] = React.useState(defaultDay ?? days[0]?.key ?? "");
  const [internalResponses, setInternalResponses] = React.useState<Record<string, DailyAgendaResponse>>({});
  const [internalJoined, setInternalJoined] = React.useState<string[]>([]);
  const key = controlledDay ?? internalDay;
  const selected = days.find((item) => item.key === key) ?? days[0];
  const headingId = React.useId();
  const responseMap = onResponse ? responses : internalResponses;
  const joinedIds = onJoin ? joined : internalJoined;
  const select = (next: string) => { if (controlledDay === undefined) setInternalDay(next); onDayChange?.(next); };
  const events = React.useMemo(() => [...(selected?.events ?? [])].sort((a, b) => a.start - b.start || a.end - b.end), [selected]);
  const nextIndex = selected ? events.findIndex((event) => event.start > selected.now) : -1;
  const insertAt = nextIndex < 0 ? events.length : nextIndex;
  const current = selected ? events.find((event) => event.start <= selected.now && event.end > selected.now) : undefined;
  const respond = (event: DailyAgendaEvent, response: DailyAgendaResponse | null) => {
    if (!selected) return;
    if (onResponse) onResponse(event, response, selected);
    else setInternalResponses((currentResponses) => {
      const next = { ...currentResponses };
      if (response) next[event.id] = response;
      else delete next[event.id];
      return next;
    });
  };
  const join = (event: DailyAgendaEvent, value: boolean) => {
    if (!selected) return;
    if (onJoin) onJoin(event, value, selected);
    else setInternalJoined((currentJoined) => value ? [...new Set([...currentJoined, event.id])] : currentJoined.filter((id) => id !== event.id));
  };

  return <section aria-labelledby={headingId} data-slot="daily-agenda" className={cn("w-full max-w-md overflow-hidden rounded-[10px] border border-outline bg-card", className)} {...props}>
    <CardHeader className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 space-y-0 px-4 py-3">
      <div className="min-w-0"><h3 id={headingId} className="typ-heading-5">{title}</h3><p aria-live="polite" className="typ-caption truncate">{selected?.date ?? "No day selected"}</p></div>
      <div role="group" aria-label="Choose day" className="flex min-w-0 gap-1">{days.map((item) => <Button key={item.key} size="xs" variant={item.key === selected?.key ? "selected" : "ghost"} aria-pressed={item.key === selected?.key} onClick={() => select(item.key)}>{item.label}</Button>)}</div>
    </CardHeader>
    <Separator />
    {selected ? <ol aria-label={`${selected.date} schedule`} className="flex flex-col gap-1 p-2">
      {events.map((event, index) => <React.Fragment key={event.id}>
        {index === insertAt ? <NowIndicator minutes={selected.now} formatTime={formatTime} /> : null}
        <AgendaRow event={event} now={selected.now} formatTime={formatTime} response={responseMap[event.id]} onRespond={(response) => respond(event, response)} isJoined={joinedIds.includes(event.id)} onJoin={onJoin || event.video ? (value) => join(event, value) : undefined} onOpen={onEventOpen ? () => onEventOpen(event, selected) : undefined} />
      </React.Fragment>)}
      {insertAt === events.length ? <NowIndicator minutes={selected.now} formatTime={formatTime} /> : null}
      {!events.length ? <li className="typ-body-muted px-2 py-5 text-center">{emptyText}</li> : null}
    </ol> : <p className="typ-body-muted px-4 py-5 text-center">{emptyText}</p>}
    <p className="sr-only" aria-live="polite">{current ? `Now: ${current.title}, until ${formatTime(current.end)}` : selected ? `${events.length} events scheduled` : ""}</p>
  </section>;
}

interface RowProps {
  event: DailyAgendaEvent;
  now: number;
  formatTime: (minutes: number) => string;
  response?: DailyAgendaResponse;
  onRespond: (response: DailyAgendaResponse | null) => void;
  isJoined: boolean;
  onJoin?: (joined: boolean) => void;
  onOpen?: () => void;
}
function AgendaRow({ event, now, formatTime, response, onRespond, isJoined, onJoin, onOpen }: RowProps) {
  const past = event.end <= now;
  const current = event.start <= now && event.end > now;
  const guests = (event.guests ?? []).map((guest) => typeof guest === "string" ? { name: guest } : guest);
  const PlaceIcon = event.video ? Video : MapPin;
  const state = response === "declined" ? "declined" : current ? "current" : past ? "past" : event.invite ? "invite" : "upcoming";
  const detail = <>
    <span className="flex w-12 shrink-0 flex-col items-end text-right tabular-nums"><span className="typ-body-bold">{formatTime(event.start).replace(/ (AM|PM)$/, "")}</span><span className="typ-caption">{formatTime(event.end).replace(/ (AM|PM)$/, "")}</span></span>
    <Separator orientation="vertical" className={cn("h-auto min-h-10 w-0.5 self-stretch rounded-full", current ? "bg-ion-deep" : event.invite && !past ? "bg-warning" : "bg-outline")} />
    <span className="min-w-0 flex-1">
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">{onOpen ? <button type="button" aria-label={`Open ${event.title}`} onClick={onOpen} className={cn("typ-body-bold min-w-0 rounded-sm text-pretty text-left outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep", response === "declined" && "line-through")}>{event.title}</button> : <span className={cn("typ-body-bold min-w-0 text-pretty", response === "declined" && "line-through")}>{event.title}</span>}{current ? <Badge tone="info" size="sm" icon={<span className="size-1.5 animate-pulse rounded-full bg-current motion-reduce:animate-none" />}>Now</Badge> : null}</span>
      <span className="typ-caption mt-0.5 flex items-start gap-1"><PlaceIcon aria-hidden className="mt-0.5 size-3 shrink-0" /><span>{event.where}</span></span>
      {event.invite && !past && !current && !response ? <span role="group" aria-label={`Respond to ${event.title}`} className="mt-2 flex flex-wrap gap-1.5"><Button size="xs" onClick={() => onRespond("accepted")}><Check /> Accept</Button><Button size="xs" variant="outline" onClick={() => onRespond("declined")}><X /> Decline</Button></span> : null}
      {response ? <span className="typ-caption mt-1.5 flex items-center gap-2" aria-live="polite">{response === "accepted" ? "You’re going" : "You declined"}<Button size="xs" variant="link" className="h-auto px-0 py-0" onClick={() => onRespond(null)}>Change</Button></span> : null}
    </span>
  </>;
  return <li data-slot="agenda-event" data-state={state} data-response={response} className={cn("flex items-start gap-2 rounded-md px-2 py-2.5", (past || response === "declined") && "opacity-60", current && "bg-info/[0.06]")}>
    {detail}
    {guests.length || current && onJoin ? <span className="flex shrink-0 flex-col items-end gap-2">
      {guests.length ? <span role="group" aria-label={`${guests.length} ${guests.length === 1 ? "guest" : "guests"}`} className="flex -space-x-1.5">{guests.slice(0, 3).map((guest) => <Avatar key={guest.name} name={guest.name} src={guest.src} size="xs" className="ring-2 ring-card" />)}{guests.length > 3 ? <span className="typ-hint relative grid size-5 place-items-center rounded-full bg-elevation-3 ring-2 ring-card">+{guests.length - 3}</span> : null}</span> : null}
      {current && onJoin ? <Button size="xs" variant={isJoined ? "outline" : "primary"} aria-pressed={isJoined} onClick={() => onJoin(!isJoined)}><Video />{isJoined ? "Joined" : "Join"}</Button> : null}
    </span> : null}
  </li>;
}

function NowIndicator({ minutes, formatTime }: { minutes: number; formatTime: (minutes: number) => string }) {
  return <li aria-label={`Current time: ${formatTime(minutes)}`} data-slot="agenda-now" className="flex items-center gap-2 py-1">
    <span className="typ-danger-body w-16 shrink-0 text-right tabular-nums">{formatTime(minutes)}</span><span aria-hidden className="size-2 shrink-0 rounded-full bg-destructive" /><Separator aria-hidden className="flex-1 bg-destructive" />
  </li>;
}

