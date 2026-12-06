import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createTwoDayClient, listSpaces, type Calendar, type CalendarEvent, type SpaceInfo, type TwoDayClient } from "../lib/twoday-client";

/** Editing draft: flat start/end strings bound to date / datetime-local inputs. */
export interface Draft {
  id?: string;
  calendarId: string;
  title: string;
  description: string;
  location: string;
  allDay: boolean;
  start: string;
  end: string;
}

/** `datetime-local` value in the browser's local timezone. */
function local(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

/**
 * TwoDay's holding hook (ported from apps/twoday's useCalendar): calendars, month agenda, draft CRUD.
 * All data goes through the plugin client (`context.call`); Spaces come from the console's own registry.
 */
export function useCalendar(client: TwoDayClient, workspaceId: string, hostSpaceIds: string[]) {
  const [calendars, setCalendars] = useState<Calendar[]>([]);
  const [calendarId, setCalendarId] = useState("");
  const [spaces, setSpaces] = useState<SpaceInfo[]>([]);
  const [spaceId, setSpaceId] = useState("");
  const [name, setName] = useState("");
  const [month, setMonth] = useState(local(new Date()).slice(0, 7));
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const lock = useRef(false);

  // Console-selected Space (single) is the default target for the new-calendar form.
  const defaultSpaceId = hostSpaceIds[0] ?? "";

  useEffect(() => {
    let active = true;
    Promise.all([client.listCalendars(), listSpaces(workspaceId)])
      .then(([c, s]) => {
        if (active) {
          setCalendars(c);
          setCalendarId(c[0]?.id ?? "");
          setSpaces(s);
          setSpaceId((current) => current || (s[0]?.id ?? ""));
        }
      })
      .catch((e) => {
        if (active) setError((e as Error).message);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, workspaceId]);

  useEffect(() => {
    let active = true;
    if (!/^\d{4}-\d{2}$/.test(month)) return;
    const [year, m] = month.split("-").map(Number);
    // Expand by one UTC day on each side, then filter in local time below.
    const from = new Date(Date.UTC(year, m - 1, 0)).toISOString().slice(0, 10);
    const to = new Date(Date.UTC(year, m, 2)).toISOString().slice(0, 10);
    setLoading(true);
    client
      .listEvents({ from, to, ...(calendarId ? { calendarId } : {}) })
      .then((rows: CalendarEvent[]) => {
        if (active)
          setEvents(
            rows
              .filter((e: CalendarEvent) => {
                const start = e.allDay ? e.startDate! : local(new Date(e.startAt!)).slice(0, 10);
                const end = e.allDay ? e.endDate! : local(new Date(e.endAt!));
                return start.slice(0, 7) <= month && end > `${month}-01${e.allDay ? "" : "T00:00"}`;
              })
              .sort((a: CalendarEvent, b: CalendarEvent) =>
                (a.startDate ?? local(new Date(a.startAt!))).localeCompare(b.startDate ?? local(new Date(b.startAt!))),
              ),
          );
      })
      .catch((e: unknown) => {
        if (active) setError((e as Error).message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, calendarId, revision, client]);

  const perform = useCallback(async (action: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }, []);

  const createCalendar = useCallback(
    () =>
      perform(async () => {
        const c = await client.createCalendar({ spaceId, name });
        setCalendars((rows) => [...rows, c]);
        setCalendarId(c.id);
        setName("");
      }),
    [client, perform, spaceId, name],
  );

  const add = useCallback(() => {
    const start = new Date();
    start.setSeconds(0, 0);
    setDraft({ calendarId, title: "", description: "", location: "", allDay: false, start: local(start), end: local(new Date(start.getTime() + 3600000)) });
  }, [calendarId]);

  const edit = useCallback(
    (e: CalendarEvent) =>
      setDraft({
        id: e.id,
        calendarId: e.calendarId,
        title: e.title,
        description: e.description,
        location: e.location,
        allDay: e.allDay,
        start: e.allDay ? e.startDate! : local(new Date(e.startAt!)),
        end: e.allDay ? e.endDate! : local(new Date(e.endAt!)),
      }),
    [],
  );

  const toggleAllDay = useCallback(
    (allDay: boolean) =>
      setDraft((d) =>
        d
          ? {
              ...d,
              allDay,
              start: allDay ? d.start.slice(0, 10) : `${d.start}T09:00`,
              end: allDay ? new Date(Date.parse(d.start.slice(0, 10)) + 86400000).toISOString().slice(0, 10) : `${d.end}T09:00`,
            }
          : null,
      ),
    [],
  );

  const save = useCallback(
    () =>
      perform(async () => {
        if (!draft) return;
        const { id, start, end, ...fields } = draft;
        if (end <= start) throw new Error("End must be after start.");
        const payload = {
          ...fields,
          startAt: draft.allDay ? null : new Date(start).toISOString(),
          endAt: draft.allDay ? null : new Date(end).toISOString(),
          startDate: draft.allDay ? start : null,
          endDate: draft.allDay ? end : null,
        };
        await (id ? client.replaceEvent(id, payload) : client.createEvent(payload));
        setDraft(null);
        setRevision((r) => r + 1);
      }),
    [client, draft, perform],
  );

  const remove = useCallback(() => {
    if (draft?.id && window.confirm("Permanently delete this event?"))
      void perform(async () => {
        await client.deleteEvent(draft.id!);
        setDraft(null);
        setRevision((r) => r + 1);
      });
  }, [client, draft?.id, perform]);

  return useMemo(
    () => ({
      calendars,
      calendarId,
      selectCalendar: (id: string) => {
        setCalendarId(id);
        setDraft(null);
      },
      spaces,
      spaceId,
      setSpaceId,
      name,
      setName,
      month,
      setMonth,
      events,
      draft,
      setDraft,
      error,
      busy,
      loading,
      createCalendar,
      add,
      edit,
      toggleAllDay,
      save,
      remove,
    }),
    [calendars, calendarId, spaces, spaceId, name, month, events, draft, error, busy, loading, createCalendar, add, edit, toggleAllDay, save, remove],
  );
}

export type TwoDayCalendar = ReturnType<typeof useCalendar>;
