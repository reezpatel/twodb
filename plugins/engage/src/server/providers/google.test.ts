import assert from "node:assert/strict";
import { test } from "node:test";
import { mapGoogleEvent, plainTextFromPayload } from "./google.js";

test("Gmail MIME prefers plain text and safely derives HTML-only text", () => {
  const encoded = (value: string) => Buffer.from(value).toString("base64url");
  assert.equal(
    plainTextFromPayload({
      mimeType: "multipart/alternative",
      parts: [
        { mimeType: "text/html", body: { data: encoded("<p>wrong</p>") } },
        { mimeType: "text/plain", body: { data: encoded("right") } },
      ],
    }),
    "right",
  );
  assert.equal(
    plainTextFromPayload({ mimeType: "text/html", body: { data: encoded("<style>x</style><p>Hello &amp; goodbye</p><script>bad()</script>") } }),
    "Hello & goodbye",
  );
});

test("Google events map timed, all-day, recurring instance and cancelled shapes", () => {
  assert.deepEqual(
    mapGoogleEvent("primary", {
      id: "recurring_20260302T100000Z",
      summary: "Meeting",
      start: { dateTime: "2026-03-02T10:00:00Z" },
      end: { dateTime: "2026-03-02T11:00:00Z" },
    }),
    {
      providerCalendarId: "primary",
      providerEventId: "recurring_20260302T100000Z",
      title: "Meeting",
      description: "",
      location: "",
      allDay: false,
      startAt: "2026-03-02T10:00:00Z",
      endAt: "2026-03-02T11:00:00Z",
      startDate: null,
      endDate: null,
      providerUpdatedAt: null,
    },
  );
  assert.equal(mapGoogleEvent("primary", { id: "all-day", start: { date: "2026-03-02" }, end: { date: "2026-03-03" } })?.allDay, true);
  assert.equal(mapGoogleEvent("primary", { id: "cancelled", status: "cancelled" }), null);
  assert.equal(mapGoogleEvent("primary", { id: "invalid" }), null);
});

test("Google accepts its documented issuer and userinfo.email scope aliases", async () => {
  const { GOOGLE_SCOPES } = await import("./google-oauth.js");
  const granted = new Set(
    "openid https://www.googleapis.com/auth/userinfo.email https://mail.google.com/ https://www.googleapis.com/auth/contacts https://www.googleapis.com/auth/calendar".split(
      " ",
    ),
  );
  const aliases: Record<string, string[]> = { email: ["email", "https://www.googleapis.com/auth/userinfo.email"] };
  assert.equal(
    GOOGLE_SCOPES.every((scope) => (aliases[scope] ?? [scope]).some((candidate) => granted.has(candidate))),
    true,
  );
});
