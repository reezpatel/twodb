import { Schema } from "effect";

// Wire types (mirroring the legacy apps/twoday manifest). Output DTOs are plain objects (the RPC boundary
// serializes JSON); input schemas below validate/decode RPC payloads — the ports of the legacy Zod schemas.

export interface Calendar {
  id: string;
  spaceId: string;
  name: string;
  color: string;
  createdAt: string;
}

export interface CalendarEvent {
  id: string;
  calendarId: string;
  title: string;
  description: string;
  location: string;
  allDay: boolean;
  startAt: string | null;
  endAt: string | null;
  startDate: string | null;
  endDate: string | null;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Input schemas.
// ---------------------------------------------------------------------------

const Id = Schema.String.pipe(Schema.minLength(1), Schema.maxLength(128));
/** The legacy `z.string().trim().min(1).max(300)` — trim, then length bounds. */
const Title = Schema.transform(Schema.Trim, Schema.String, { strict: true, decode: (v) => v, encode: (v) => v }).pipe(
  Schema.minLength(1),
  Schema.maxLength(300),
);
const Color = Schema.String.pipe(Schema.pattern(/^#[0-9a-fA-F]{6}$/));

/** Offset-aware instant, normalized to a UTC ISO string (the legacy `z.string().datetime({ offset: true })`). */
const Instant = Schema.transform(
  Schema.String.pipe(
    Schema.pattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?([zZ]|[+-]\d{2}:\d{2})$/),
    Schema.filter((value) => (Number.isFinite(Date.parse(value)) ? undefined : "Invalid timestamp")),
  ),
  Schema.String,
  { strict: true, decode: (v) => new Date(v).toISOString(), encode: (v) => v },
);

/** Calendar day `YYYY-MM-DD` — a *real* calendar date (the legacy `z.string().date()`). */
const Day = Schema.String.pipe(
  Schema.pattern(/^\d{4}-\d{2}-\d{2}$/),
  Schema.filter((v) => {
    const [y, m, d] = v.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? undefined : "Invalid calendar date";
  }),
);

export class CreateCalendarInput extends Schema.Class<CreateCalendarInput>("CreateCalendarInput")({
  spaceId: Id,
  name: Title.pipe(Schema.maxLength(200)),
  color: Schema.optionalWith(Color, { default: () => "#235d42" }),
}) {}

const EventFields = Schema.Struct({
  calendarId: Id,
  title: Title,
  description: Schema.optionalWith(Schema.String.pipe(Schema.maxLength(20000)), { default: () => "" }),
  location: Schema.optionalWith(Schema.String.pipe(Schema.maxLength(1000)), { default: () => "" }),
  allDay: Schema.optionalWith(Schema.Boolean, { default: () => false }),
  startAt: Schema.optionalWith(Schema.NullOr(Instant), { default: () => null }),
  endAt: Schema.optionalWith(Schema.NullOr(Instant), { default: () => null }),
  startDate: Schema.optionalWith(Schema.NullOr(Day), { default: () => null }),
  endDate: Schema.optionalWith(Schema.NullOr(Day), { default: () => null }),
});

/**
 * The filter runs before `Schema.optional` defaults are applied, so absent fields arrive as `undefined`
 * (treated exactly like null here).
 */
const eventIsValid = (v: { allDay?: boolean; startAt?: string | null; endAt?: string | null; startDate?: string | null; endDate?: string | null }) =>
  v.allDay
    ? v.startDate != null && v.endDate != null && v.endDate > v.startDate && v.startAt == null && v.endAt == null
    : v.startAt != null && v.endAt != null && v.endAt > v.startAt && v.startDate == null && v.endDate == null;

/**
 * The legacy `eventInput` superRefine: an exclusive end after start; all-day events use dates only, timed
 * events use timestamps only.
 */
export class CreateEventInput extends Schema.Class<CreateEventInput>("CreateEventInput")(
  EventFields.pipe(
    Schema.filter((v) =>
      eventIsValid(v) ? undefined : "Provide an exclusive end after start; all-day events use dates only, timed events use timestamps only.",
    ),
  ),
) {}

export class DeleteEventInput extends Schema.Class<DeleteEventInput>("DeleteEventInput")({ id: Id }) {}

/** `PUT /events/:id` — replace every field; the row id travels with the payload. */
export class ReplaceEventInput extends Schema.Class<ReplaceEventInput>("ReplaceEventInput")(
  Schema.Struct({ id: Id, ...EventFields.fields }).pipe(
    Schema.filter((v) =>
      eventIsValid(v) ? undefined : "Provide an exclusive end after start; all-day events use dates only, timed events use timestamps only.",
    ),
  ),
) {}

const Limit = Schema.Number.pipe(Schema.int(), Schema.between(1, 500));

export class ListEventsInput extends Schema.Class<ListEventsInput>("ListEventsInput")({
  calendarId: Schema.optional(Id),
  from: Day,
  to: Day,
  limit: Schema.optionalWith(Limit, { default: () => 500 }),
  offset: Schema.optionalWith(Schema.Number.pipe(Schema.int(), Schema.greaterThanOrEqualTo(0)), { default: () => 0 }),
}) {}
