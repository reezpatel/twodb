import type { IncomingEvent, IncomingMessage } from "../domain.js";

const json = async (response: Response) => {
  if (!response.ok) throw new Error(`Google API request failed (${response.status})`);
  return response.json() as Promise<Record<string, unknown>>;
};
const get = (path: string, token: string) =>
  fetch(`https://www.googleapis.com${path}`, {
    headers: { authorization: `Bearer ${token}`, accept: "application/json" },
    signal: AbortSignal.timeout(30_000),
  });
const text = (value: unknown) => (typeof value === "string" ? value : "");
const decodeBody = (value: string) => Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
const htmlText = (value: string) =>
  value
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");

interface MimePart {
  mimeType?: string;
  body?: { data?: string };
  parts?: MimePart[];
  headers?: { name?: string; value?: string }[];
}
export function plainTextFromPayload(payload: MimePart): string {
  if (payload.mimeType === "text/plain" && payload.body?.data) return decodeBody(payload.body.data).slice(0, 100_000);
  if (payload.mimeType?.startsWith("multipart/")) {
    for (const part of payload.parts ?? []) {
      if (part.mimeType === "text/html") continue;
      const value = plainTextFromPayload(part);
      if (value) return value;
    }
  }
  if (payload.mimeType === "text/html" && payload.body?.data) return htmlText(decodeBody(payload.body.data)).trim().slice(0, 100_000);
  return "";
}
const header = (payload: MimePart, name: string) => payload.headers?.find((item) => item.name?.toLowerCase() === name.toLowerCase())?.value ?? "";

export async function fetchGmailInbox(token: string): Promise<IncomingMessage[]> {
  const ids: string[] = [];
  let pageToken = "";
  do {
    const query = new URLSearchParams({ maxResults: "100", labelIds: "INBOX", includeSpamTrash: "false" });
    if (pageToken) query.set("pageToken", pageToken);
    const page = await json(await get(`/gmail/v1/users/me/messages?${query}`, token));
    for (const item of (page.messages ?? []) as { id?: string }[]) if (item.id) ids.push(item.id);
    pageToken = text(page.nextPageToken);
  } while (pageToken && ids.length < 100);
  const result: IncomingMessage[] = [];
  for (const id of ids.slice(0, 100)) {
    const message = await json(await get(`/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=full`, token));
    const payload = (message.payload ?? {}) as MimePart;
    const internalDate = Number(message.internalDate);
    result.push({
      providerId: id,
      threadId: text(message.threadId) || null,
      sender: header(payload, "from"),
      recipients: [header(payload, "to"), header(payload, "cc")].filter(Boolean).join(", "),
      subject: header(payload, "subject") || "(no subject)",
      text: plainTextFromPayload(payload) || "[No plain-text body is available]",
      date: new Date(Number.isFinite(internalDate) ? internalDate : Date.now()).toISOString(),
    });
  }
  return result;
}

interface GoogleEvent {
  id?: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  updated?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
}
export function mapGoogleEvent(calendarId: string, event: GoogleEvent): IncomingEvent | null {
  if (!event.id || event.status === "cancelled") return null;
  const allDay = Boolean(event.start?.date);
  const startAt = event.start?.dateTime ?? null;
  const endAt = event.end?.dateTime ?? null;
  const startDate = event.start?.date ?? null;
  const endDate = event.end?.date ?? null;
  if (allDay ? !startDate || !endDate : !startAt || !endAt) return null;
  return {
    providerCalendarId: calendarId,
    providerEventId: event.id,
    title: event.summary ?? "(untitled event)",
    description: event.description ?? "",
    location: event.location ?? "",
    allDay,
    startAt: allDay ? null : startAt,
    endAt: allDay ? null : endAt,
    startDate: allDay ? startDate : null,
    endDate: allDay ? endDate : null,
    providerUpdatedAt: event.updated ?? null,
  };
}

export async function fetchGoogleEvents(token: string, from: string, to: string): Promise<IncomingEvent[]> {
  const calendars: string[] = [];
  let calendarPage = "";
  do {
    const query = new URLSearchParams({ maxResults: "100" });
    if (calendarPage) query.set("pageToken", calendarPage);
    const page = await json(await get(`/calendar/v3/users/me/calendarList?${query}`, token));
    for (const item of (page.items ?? []) as { id?: string }[]) if (item.id) calendars.push(item.id);
    calendarPage = text(page.nextPageToken);
  } while (calendarPage && calendars.length < 100);
  const result: IncomingEvent[] = [];
  for (const calendarId of calendars.slice(0, 100)) {
    let pageToken = "";
    let pages = 0;
    do {
      const query = new URLSearchParams({
        singleEvents: "true",
        showDeleted: "true",
        timeMin: `${from}T00:00:00Z`,
        timeMax: `${to}T00:00:00Z`,
        maxResults: "250",
      });
      if (pageToken) query.set("pageToken", pageToken);
      const page = await json(await get(`/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?${query}`, token));
      for (const event of (page.items ?? []) as GoogleEvent[]) {
        const mapped = mapGoogleEvent(calendarId, event);
        if (mapped) result.push(mapped);
      }
      pageToken = text(page.nextPageToken);
      pages++;
    } while (pageToken && pages < 10);
  }
  return result;
}
