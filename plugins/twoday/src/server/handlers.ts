import { Effect } from "effect";
import { allowsSpace, scope } from "./scope.js";
import { badRequest, decode, fail, safe } from "./errors.js";
import * as D from "./domain.js";
import * as repo from "./repository.js";
import { PluginDatabase } from "@twodb/plugin-sdk/server";

/** Guard a caller-supplied Space on writes: it must be within the actor's allowed set. */
const requireSpace = (spaceId: string) =>
  Effect.gen(function* () {
    const sc = yield* scope;
    if (!allowsSpace(sc, spaceId)) return yield* fail("space_forbidden", "space_forbidden");
    return spaceId;
  });

const fields = (v: {
  calendarId: string;
  title: string;
  description: string;
  location: string;
  allDay: boolean;
  startAt: string | null;
  endAt: string | null;
  startDate: string | null;
  endDate: string | null;
}): repo.EventFields => ({
  calendarId: v.calendarId,
  title: v.title,
  description: v.description,
  location: v.location,
  allDay: v.allDay,
  startAt: v.startAt,
  endAt: v.endAt,
  startDate: v.startDate,
  endDate: v.endDate,
});

export const handlers = {
  // --- calendars ---

  "calendars.list": () =>
    safe(
      Effect.gen(function* () {
        return yield* repo.listCalendars(yield* PluginDatabase, yield* scope);
      }),
    ),

  "calendars.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.CreateCalendarInput, input);
        yield* requireSpace(body.spaceId);
        return yield* repo.createCalendar(yield* PluginDatabase, yield* scope, { spaceId: body.spaceId, name: body.name, color: body.color });
      }),
    ),

  // --- events ---

  "events.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.ListEventsInput, input ?? {});
        // The legacy rangeQuery refine: a positive range of at most 366 days.
        if (!(body.to > body.from && Date.parse(body.to) - Date.parse(body.from) <= 366 * 86_400_000))
          return yield* badRequest("invalid_range", "Range must be positive and at most 366 days");
        return yield* repo.listEvents(yield* PluginDatabase, yield* scope, {
          calendarId: body.calendarId,
          from: body.from,
          to: body.to,
          limit: body.limit,
          offset: body.offset,
        });
      }),
    ),

  "events.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.CreateEventInput, input);
        const created = yield* repo.createEvent(yield* PluginDatabase, yield* scope, fields(body));
        if (!created) return yield* fail("calendar_not_found", "calendar_not_found");
        return created;
      }),
    ),

  "events.replace": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.ReplaceEventInput, input);
        const updated = yield* repo.replaceEvent(yield* PluginDatabase, yield* scope, body.id, fields(body));
        if (!updated) return yield* fail("event_not_found", "event_not_found");
        return updated;
      }),
    ),

  "events.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.DeleteEventInput, input);
        const deleted = yield* repo.deleteEvent(yield* PluginDatabase, yield* scope, body.id);
        if (!deleted) return yield* fail("event_not_found", "event_not_found"); // legacy: DELETE on a missing event is a 404
        return { ok: true };
      }),
    ),
};

export type Handlers = typeof handlers;
