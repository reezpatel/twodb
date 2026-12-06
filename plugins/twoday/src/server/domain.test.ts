import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Effect, Exit, Schema } from "effect";
import { CreateEventInput, CreateCalendarInput, ListEventsInput, ReplaceEventInput } from "./domain.js";
import { decode } from "./errors.js";

/** The input schemas carry the legacy zod contract; run them through the handler decode path. */
const decodeInput = <A, I>(schema: Schema.Schema<A, I>, input: unknown) => Effect.runPromiseExit(decode(schema, input));
const rejects = async (schema: Schema.Schema<any, any>, input: unknown) => Exit.isFailure(await decodeInput(schema, input));
const accepts = async (schema: Schema.Schema<any, any>, input: unknown) => {
  const exit = await decodeInput(schema, input);
  return Exit.isSuccess(exit) ? exit.value : null;
};

const timed = { calendarId: "cal_1", title: "Meeting", startAt: "2026-03-02T10:00:00+02:00", endAt: "2026-03-02T11:00:00+02:00" };
const allDay = { calendarId: "cal_1", title: "Day off", allDay: true, startDate: "2026-03-01", endDate: "2026-03-02" };

describe("TwoDay domain inputs", () => {
  it("normalizes offset-aware timestamps to UTC and applies defaults", async () => {
    const v = await accepts(CreateEventInput, timed);
    assert.ok(v);
    assert.equal(v.startAt, "2026-03-02T08:00:00.000Z");
    assert.equal(v.endAt, "2026-03-02T09:00:00.000Z");
    assert.equal(v.description, "");
    assert.equal(v.location, "");
    assert.equal(v.allDay, false);
    assert.equal(v.startDate, null);
    assert.equal(v.endDate, null);
  });

  it("accepts all-day events with an exclusive end date", async () => {
    const v = await accepts(CreateEventInput, allDay);
    assert.ok(v);
    assert.equal(v.startDate, "2026-03-01");
    assert.equal(v.endDate, "2026-03-02");
    assert.equal(v.startAt, null);
    assert.equal(v.endAt, null);
  });

  it("rejects a non-positive timed interval", async () => {
    assert.ok(await rejects(CreateEventInput, { ...timed, endAt: timed.startAt }));
  });

  it("rejects mixed timed/all-day field sets", async () => {
    assert.ok(await rejects(CreateEventInput, { ...timed, allDay: true, startDate: "2026-03-01", endDate: "2026-03-02" }));
    assert.ok(await rejects(CreateEventInput, { ...allDay, startAt: timed.startAt }));
    assert.ok(await rejects(CreateEventInput, { calendarId: "cal_1", title: "x", startAt: null, endAt: null })); // neither set
  });

  it("rejects naive timestamps and malformed dates", async () => {
    assert.ok(await rejects(CreateEventInput, { ...timed, startAt: "2026-03-02T10:00:00" })); // no offset
    assert.ok(await rejects(CreateEventInput, { ...timed, startAt: "not a date" }));
    assert.ok(await rejects(CreateEventInput, { ...allDay, startDate: "2026-02-30" })); // not a real calendar date
    assert.ok(await rejects(CreateEventInput, { ...allDay, endDate: "2026-13-01" }));
  });

  it("applies the same field contract to replaceEvent (plus id)", async () => {
    const v = await accepts(ReplaceEventInput, { id: "evt_1", ...timed, title: "Updated" });
    assert.ok(v);
    assert.equal(v.id, "evt_1");
    assert.equal(v.title, "Updated");
    assert.ok(await rejects(ReplaceEventInput, { id: "evt_1", ...timed, endAt: timed.startAt }));
    assert.ok(await rejects(ReplaceEventInput, { ...timed })); // missing id
  });

  it("defaults the calendar color and validates its shape", async () => {
    const v = await accepts(CreateCalendarInput, { spaceId: "spc_main", name: "Work" });
    assert.ok(v);
    assert.equal(v.color, "#235d42");
    assert.ok(await accepts(CreateCalendarInput, { spaceId: "spc_main", name: "Work", color: "#A1B2C3" }));
    assert.ok(await rejects(CreateCalendarInput, { spaceId: "spc_main", name: "Work", color: "green" }));
    assert.ok(await rejects(CreateCalendarInput, { spaceId: "spc_main", name: "   " })); // trim + min(1)
    assert.ok(await rejects(CreateCalendarInput, { spaceId: "spc_main", name: "x".repeat(201) }));
  });

  it("bounds pagination and validates range dates", async () => {
    const v = await accepts(ListEventsInput, { from: "2026-03-01", to: "2026-04-01", calendarId: "cal_1" });
    assert.ok(v);
    assert.equal(v.limit, 500);
    assert.equal(v.offset, 0);
    assert.ok(await rejects(ListEventsInput, { from: "2026-03-01", to: "2026-04-01", limit: 501 }));
    assert.ok(await rejects(ListEventsInput, { from: "2026-03-01", to: "2026-04-01", offset: -1 }));
    assert.ok(await rejects(ListEventsInput, { from: "2026-02-30", to: "2026-03-02" })); // legacy 400 for invalid dates
    // The from<to and 366-day bounds are enforced in the handler (`events.list` invalid_range).
  });

  it("trims event titles and enforces length bounds", async () => {
    const v = await accepts(CreateEventInput, { ...timed, title: "  Padded  " });
    assert.ok(v);
    assert.equal(v.title, "Padded");
    assert.ok(await rejects(CreateEventInput, { ...timed, title: "  " }));
    assert.ok(await rejects(CreateEventInput, { ...timed, title: "x".repeat(301) }));
  });
});
