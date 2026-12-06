import { Effect } from "effect";
import { ulid } from "ulid";
import type { PluginDatabase as SqlClient } from "@twodb/plugin-sdk/server";
import type { Calendar, CalendarEvent } from "./domain.js";
import { frag, raw, type Fragment } from "./domain/fragment.js";
import type { Scope } from "./scope.js";

export type Db = SqlClient;

// --- row types (snake_case straight from Postgres; timestamptz → Date | string, date → Date) ---

export interface CalendarRow {
  id: string;
  workspace_id: string;
  space_id: string;
  name: string;
  color: string;
  created_at: Date | string;
}

export interface EventRow {
  id: string;
  workspace_id: string;
  calendar_id: string;
  title: string;
  description: string;
  location: string;
  all_day: boolean;
  start_at: Date | string | null;
  end_at: Date | string | null;
  /** pg parses `date` columns as local-midnight Dates; `day()` re-formats to YYYY-MM-DD. */
  start_date: Date | string | null;
  end_date: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

// --- helpers ---

const newId = (prefix: string) => `${prefix}_${ulid()}`;

const iso = (d: Date | string | null | undefined): string | null => (d == null ? null : d instanceof Date ? d.toISOString() : d);

const pad = (n: number) => String(n).padStart(2, "0");
/** `date` columns arrive as local-midnight Dates — render back to the stored calendar day. */
const day = (d: Date | string | null | undefined): string | null => {
  if (d == null) return null;
  if (typeof d === "string") return d;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const spaceScope = (scope: Scope): Fragment => (scope.allSpaces ? raw("true") : frag`space_id = any(${scope.spaceIds}::text[])`);

const rowToCalendar = (r: CalendarRow): Calendar => ({
  id: r.id,
  spaceId: r.space_id,
  name: r.name,
  color: r.color,
  createdAt: iso(r.created_at)!,
});

const rowToEvent = (r: EventRow): CalendarEvent => ({
  id: r.id,
  calendarId: r.calendar_id,
  title: r.title,
  description: r.description,
  location: r.location,
  allDay: r.all_day,
  startAt: iso(r.start_at),
  endAt: iso(r.end_at),
  startDate: day(r.start_date),
  endDate: day(r.end_date),
  createdAt: iso(r.created_at)!,
  updatedAt: iso(r.updated_at)!,
});

/** Calendar ids of the caller's allowed Spaces (the subquery the legacy server re-used everywhere). */
const calendarIds = (scope: Scope): Fragment => frag`select id from calendar where workspace_id = ${scope.workspaceId} and ${spaceScope(scope)}`;

// --- calendars ---

export function listCalendars(sql: Db, scope: Scope) {
  return Effect.gen(function* () {
    const rows = yield* sql<CalendarRow>`select * from calendar where workspace_id = ${scope.workspaceId} and ${spaceScope(scope)} order by name`;
    return rows.map(rowToCalendar);
  });
}

export function createCalendar(sql: Db, scope: Scope, input: { spaceId: string; name: string; color: string }) {
  return Effect.gen(function* () {
    const id = newId("cal");
    const rows = yield* sql<CalendarRow>`insert into calendar (id, workspace_id, space_id, name, color, created_at)
      values (${id}, ${scope.workspaceId}, ${input.spaceId}, ${input.name}, ${input.color}, ${new Date().toISOString()})
      returning *`;
    return rowToCalendar(rows[0]!);
  });
}

/** Calendar row visible to this scope, or null. */
export function findCalendar(sql: Db, scope: Scope, id: string) {
  return Effect.map(
    sql<CalendarRow>`select * from calendar where id = ${id} and workspace_id = ${scope.workspaceId} and ${spaceScope(scope)} limit 1`,
    (rows) => rows[0] ?? null,
  );
}

// --- events ---

export interface EventFields {
  calendarId: string;
  title: string;
  description: string;
  location: string;
  allDay: boolean;
  startAt: string | null;
  endAt: string | null;
  startDate: string | null;
  endDate: string | null;
}

export function createEvent(sql: Db, scope: Scope, input: EventFields) {
  return Effect.gen(function* () {
    const calendar = yield* findCalendar(sql, scope, input.calendarId);
    if (!calendar) return null;
    const id = newId("evt");
    const nowIso = new Date().toISOString();
    const rows = yield* sql<EventRow>`insert into event (
      id, workspace_id, calendar_id, title, description, location, all_day, start_at, end_at, start_date, end_date, created_at, updated_at
    ) values (
      ${id}, ${scope.workspaceId}, ${input.calendarId}, ${input.title}, ${input.description}, ${input.location},
      ${input.allDay}, ${input.startAt}, ${input.endAt}, ${input.startDate}, ${input.endDate}, ${nowIso}, ${nowIso}
    ) returning *`;
    return rowToEvent(rows[0]!);
  });
}

export function replaceEvent(sql: Db, scope: Scope, id: string, input: EventFields) {
  return Effect.gen(function* () {
    const rows = yield* sql<EventRow>`update event set
      calendar_id = ${input.calendarId}, title = ${input.title}, description = ${input.description}, location = ${input.location},
      all_day = ${input.allDay}, start_at = ${input.startAt}, end_at = ${input.endAt},
      start_date = ${input.startDate}, end_date = ${input.endDate}, updated_at = ${new Date().toISOString()}
      where id = ${id}
        and calendar_id = ${input.calendarId}
        and calendar_id in (${calendarIds(scope)})
      returning *`;
    return rows[0] ? rowToEvent(rows[0]) : null;
  });
}

export function deleteEvent(sql: Db, scope: Scope, id: string) {
  return Effect.gen(function* () {
    const rows = yield* sql<{ id: string }>`delete from event where id = ${id} and calendar_id in (${calendarIds(scope)}) returning id`;
    return rows.length > 0;
  });
}

/**
 * Events overlapping [from, to): all-day by their date span (startDate < to and endDate > from), timed by
 * [from T00:00Z, to T00:00Z) — exactly the legacy overlap predicate.
 */
export function listEvents(sql: Db, scope: Scope, query: { calendarId?: string; from: string; to: string; limit: number; offset: number }) {
  return Effect.gen(function* () {
    const conditions: Fragment[] = [frag`calendar_id in (${calendarIds(scope)})`];
    if (query.calendarId) conditions.push(frag`calendar_id = ${query.calendarId}`);
    conditions.push(
      frag`((all_day and start_date < ${query.to}::date and end_date > ${query.from}::date)
        or (not all_day and start_at < ${`${query.to}T00:00:00.000Z`}::timestamptz and end_at > ${`${query.from}T00:00:00.000Z`}::timestamptz))`,
    );
    const where = frag`${frag.join(" and ", false)(conditions)}`;
    const rows = yield* sql<EventRow>`select * from event where ${where}
      order by start_date nulls last, start_at nulls last, id
      limit ${query.limit} offset ${query.offset}`;
    return rows.map(rowToEvent);
  });
}
