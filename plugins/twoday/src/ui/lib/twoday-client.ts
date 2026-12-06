import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

// Wire types (shared with the backend's Effect Schema — see src/server/domain.ts). The client executes the
// plugin's RPCs through the console host (`context.call`), never fetch/cookies/auth.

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

export interface SpaceInfo {
  id: string;
  name: string;
}

/** Error thrown by the host transport: `call` rejects with an Error whose message is the error code. */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/** `GET /api/spaces` — the console's own endpoint (the plugin UI runs on the console origin). */
export async function listSpaces(workspaceId: string): Promise<SpaceInfo[]> {
  const response = await fetch(`/api/spaces?workspaceId=${encodeURIComponent(workspaceId)}`, { credentials: "include" });
  if (!response.ok) throw new ApiError(response.status, "spaces_unavailable", "Unable to load Spaces");
  const body = (await response.json()) as { spaces?: Array<{ id: string; name: string }> };
  return (body.spaces ?? []).map((s) => ({ id: s.id, name: s.name }));
}

export interface TwoDayClient {
  listCalendars(): Promise<Calendar[]>;
  createCalendar(input: { spaceId: string; name: string; color?: string }): Promise<Calendar>;
  listEvents(q: { from: string; to: string; calendarId?: string; limit?: number; offset?: number }): Promise<CalendarEvent[]>;
  createEvent(input: {
    calendarId: string;
    title: string;
    description?: string;
    location?: string;
    allDay: boolean;
    startAt: string | null;
    endAt: string | null;
    startDate: string | null;
    endDate: string | null;
  }): Promise<CalendarEvent>;
  replaceEvent(
    id: string,
    input: {
      calendarId: string;
      title: string;
      description?: string;
      location?: string;
      allDay: boolean;
      startAt: string | null;
      endAt: string | null;
      startDate: string | null;
      endDate: string | null;
    },
  ): Promise<CalendarEvent>;
  deleteEvent(id: string): Promise<{ ok: boolean }>;
}

/** Typed client over the plugin's own RPCs, executed by the console host (`context.call`). */
export function createTwoDayClient(context: ConsolePluginContext): TwoDayClient {
  const call = async <T>(method: string, payload?: unknown): Promise<T> => {
    try {
      return await context.call<T>(method, payload);
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : String(cause ?? "error");
      throw new ApiError(0, code, code);
    }
  };

  return {
    listCalendars: () => call<Calendar[]>("calendars.list", {}),
    createCalendar: (input: { spaceId: string; name: string; color?: string }) => call<Calendar>("calendars.create", input),
    listEvents: (q: { from: string; to: string; calendarId?: string; limit?: number; offset?: number }) => call<CalendarEvent[]>("events.list", q),
    createEvent: (input: {
      calendarId: string;
      title: string;
      description?: string;
      location?: string;
      allDay: boolean;
      startAt: string | null;
      endAt: string | null;
      startDate: string | null;
      endDate: string | null;
    }) => call<CalendarEvent>("events.create", input),
    replaceEvent: (id: string, input: Omit<Parameters<TwoDayClient["createEvent"]>[0], never>) => call<CalendarEvent>("events.replace", { id, ...input }),
    deleteEvent: (id: string) => call<{ ok: boolean }>("events.delete", { id }),
  };
}
