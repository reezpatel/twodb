import { Badge, Button, ColorDot, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, FormDialog, Input, Prose, Rows, Row, Select, Stack, Text, Textarea } from "@twodb/blocks";
import { useState } from "react";
import type { Answer, EventRow, Occurrence, Person, Which } from "../api/engage.ts";
import { messageOf } from "../host.ts";
import { newId } from "../lib/ids.ts";
import { isAddress, nameOf, wholeName } from "../lib/people.ts";
import { describeRepeat, readRepeat, writeRepeat, type Every, type Repeat } from "../lib/repeat.ts";
import { addDays, atTime, DAY, dayAt, dayUtc, daysBetween, HOUR, isDay, MINUTE, timeField, utcDay, weekday, type Day } from "../lib/time.ts";
import { AnswerButtons } from "../mail/InviteBox.tsx";
import { useEngage } from "../parts/context.tsx";
import { useAction } from "../parts/data.ts";
import { Toggle } from "../settings/AccountsPage.tsx";
import { zones } from "../settings/OtherPages.tsx";
import { People } from "../write/WritePanel.tsx";
import { daysOf, myCalendars } from "./data.ts";

const ANSWERS: Record<Answer, string> = { Waiting: "No answer yet", Yes: "Comes", No: "Does not come", Maybe: "Maybe" };
const web = (link: string) => /^https?:\/\//i.test(link);

/** Everything about an event. */
export function EventDetails({ of: o, onEdit, onDelete, onClose }: { of: Occurrence; onEdit: () => void; onDelete: () => void; onClose: () => void }) {
  const { host, start, me, show, zone, mine } = useEngage();
  const e = o.event;
  const of = myCalendars(start.calendars, start.calendar_views, me.user).find((c) => c.calendar.id === e.calendar_id);
  const [first, last] = daysOf(o, zone);
  const when = e.all_day
    ? first === last ? show.day(first) : `${show.shortDay(first)} to ${show.shortDay(last)}`
    : first === last ? `${show.day(first)}, ${show.time(o.starts_at)} to ${show.time(o.ends_at)}` : `${show.full(o.starts_at)} to ${show.full(o.ends_at)}`;
  const invited = e.guests.some((g) => mine.includes(g.person.address.toLowerCase())) && !mine.includes(e.organizer?.address.toLowerCase() ?? "");
  const readOnly = of?.calendar.read_only ?? true;
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent scroll="body">
        <DialogHeader>
          <DialogTitle>{e.title || "Without a title"}</DialogTitle>
          <DialogDescription>{when}</DialogDescription>
        </DialogHeader>
        <Stack gap="md">
          <Stack direction="row" gap="sm" align="center" wrap>
            <ColorDot color={of?.color} />
            <Text variant="muted">{of?.calendar.name ?? "Calendar"}</Text>
            {e.state === "cancelled" ? <Badge tone="danger" size="sm">Cancelled</Badge> : e.state === "tentative" ? <Badge size="sm">Not certain</Badge> : null}
          </Stack>
          {e.repeats || e.series_id ? <Text variant="muted">{e.repeats ? describeRepeat(e.repeats, e.time_zone, show.weekday) : "Changed for this day only"}</Text> : null}
          {!e.all_day && e.time_zone !== zone ? <Text variant="caption">{`${timeField(o.starts_at, e.time_zone)} in ${e.time_zone}`}</Text> : null}
          {e.location ? <Text>{e.location}</Text> : null}
          {e.link ? (
            web(e.link) ? (
              <Stack direction="row">
                <Button size="sm" variant="secondary" onClick={() => host.openPage(e.link!)}>
                  Open the link
                </Button>
              </Stack>
            ) : (
              <Text>{e.link}</Text>
            )
          ) : null}
          {e.description ? <Prose>{e.description}</Prose> : null}
          {e.guests.length ? (
            <Rows>
              {e.guests.map((g) => (
                <Row key={g.person.address} title={nameOf(g.person)} description={`${ANSWERS[g.answer]}${g.optional ? ", optional" : ""}${g.person.address === e.organizer?.address ? ", invites" : ""}`} />
              ))}
            </Rows>
          ) : null}
          {e.organizer && !e.guests.some((g) => g.person.address === e.organizer!.address) ? <Text variant="caption">Invited by {wholeName(e.organizer)}</Text> : null}
          {invited ? <AnswerButtons event={e} /> : null}
        </Stack>
        <DialogFooter>
          {readOnly ? (
            <Text variant="caption">This calendar can only be read.</Text>
          ) : (
            <>
              <Button variant="outlineDanger" onClick={onDelete}>
                Delete
              </Button>
              <Button onClick={onEdit}>Edit</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Part = "this" | "from" | "all";
/** Which ones of a repeating event are meant. */
function PartField({ value, onChange, without }: { value: Part; onChange: (p: Part) => void; without?: Part }) {
  const all: { value: Part; label: string }[] = [{ value: "this", label: "Only this one" }, { value: "from", label: "This one and all later ones" }, { value: "all", label: "All" }];
  return (
    <Field label="This event repeats. Change">
      <Select value={value} onValueChange={(v) => onChange(v as Part)} options={all.filter((x) => x.value !== without)} />
    </Field>
  );
}
const which = (part: Part, starts_at: number): Which => (part === "all" ? "All" : part === "this" ? { OnlyThis: { starts_at } } : { FromHere: { starts_at } });

export function DeleteEvent({ of: o, onClose }: { of: Occurrence; onClose: () => void }) {
  const { host } = useEngage();
  const [part, setPart] = useState<Part>(o.event.repeats ? "this" : "all");
  const [tell, setTell] = useState(true);
  const action = useAction(() => host.call("engage.event.delete", { id: o.event.id, which: which(part, o.starts_at), tell_guests: o.event.guests.length > 0 && tell }), ["calendar"], "The event was deleted.");
  return (
    <FormDialog open onOpenChange={onClose} title={`Delete “${o.event.title}”?`} submitLabel="Delete" submitVariant="danger" busy={action.isPending} error={action.error && messageOf(action.error)} onSubmit={() => action.mutate(undefined, { onSuccess: onClose })}>
      {o.event.repeats ? <PartField value={part} onChange={setPart} /> : <Text variant="muted">This cannot be undone.</Text>}
      {o.event.guests.length ? <Toggle label="Tell the guests by mail" on={tell} onChange={setTell} /> : null}
    </FormDialog>
  );
}

const REMINDERS: [string, string][] = [["calendar", "As in the calendar"], ["", "None"], ["0", "When it starts"], ["5", "5 minutes before"], ["10", "10 minutes before"], ["30", "30 minutes before"], ["60", "1 hour before"], ["1440", "1 day before"], ["10080", "1 week before"]];
const EVERY: Record<Every, string> = { DAILY: "Every day", WEEKLY: "Every week", MONTHLY: "Every month", YEARLY: "Every year" };
/** After the end of the last one. */
const NEVER = Date.UTC(9999, 0, 1);

export interface NewEvent {
  day: Day;
  /** `09:30`; without it, the whole day. */
  time?: string;
  guests?: Person[];
}

/** Creates an event, or changes one. */
export function EditEvent({ of: o, start: at, onClose }: { of?: Occurrence; start?: NewEvent; onClose: () => void }) {
  const { host, start, me, zone: here, show } = useEngage();
  const old = o?.event;
  const calendars = myCalendars(start.calendars, start.calendar_views, me.user).filter((c) => !c.calendar.read_only);
  const [calendar, setCalendar] = useState<string>(old?.calendar_id ?? calendars.find((c) => c.calendar.id === start.preference?.default_calendar)?.calendar.id ?? calendars[0]?.calendar.id ?? "");
  const [title, setTitle] = useState(old?.title ?? "");
  const [allDay, setAllDay] = useState(old ? old.all_day : !!at && !at.time);
  const [zone, setZone] = useState(old && !old.all_day ? old.time_zone : here);
  const begin = o?.starts_at ?? atTime(at?.day ?? dayAt(Date.now(), here), at?.time ?? "09:00", here);
  const finish = o?.ends_at ?? begin + HOUR;
  const [from, setFrom] = useState(old?.all_day ? utcDay(begin) : dayAt(begin, zone));
  const [to, setTo] = useState(old?.all_day ? utcDay(Math.max(finish - DAY, begin)) : dayAt(finish, zone));
  const [startTime, setStartTime] = useState(old?.all_day ? "09:00" : timeField(begin, zone));
  const [endTime, setEndTime] = useState(old?.all_day ? "10:00" : timeField(finish, zone));
  const [location, setLocation] = useState(old?.location ?? "");
  const [link, setLink] = useState(old?.link ?? "");
  const [description, setDescription] = useState(old?.description ?? "");
  const [guests, setGuests] = useState<Person[]>(old?.guests.map((g) => g.person) ?? at?.guests ?? []);
  const [tell, setTell] = useState(true);
  const [reminder, setReminder] = useState(old?.reminders ? old.reminders.join(",") : "calendar");
  const [busy, setBusy] = useState(old?.busy ?? true);
  const known = old?.repeats ? readRepeat(old.repeats, old.time_zone) : null;
  const [repeat, setRepeat] = useState<Repeat | "special" | null>(old?.repeats ? (known ?? "special") : null);
  const [part, setPart] = useState<Part>(old?.repeats ? "this" : "all");

  const wrongDay = !isDay(from) || !isDay(to);
  const starts = wrongDay ? 0 : allDay ? dayUtc(from) : atTime(from, startTime, zone);
  const ends = wrongDay ? 0 : allDay ? dayUtc(to) + DAY : atTime(to, endTime, zone);
  const late = !wrongDay && ends < (allDay ? starts + DAY : starts);
  const wrongGuest = guests.find((g) => !isAddress(g.address));
  // The end moves with the start.
  const moveFrom = (d: Day) => {
    if (isDay(d) && isDay(from) && isDay(to)) setTo(addDays(to, daysBetween(from, d)));
    setFrom(d);
  };
  const moveStart = (t: string) => {
    const minutes = (x: string) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3, 5));
    if (t && startTime && endTime && from === to && minutes(endTime) >= minutes(startTime)) {
      const end = Math.min(minutes(t) + minutes(endTime) - minutes(startTime), 1439);
      setEndTime(`${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`);
    }
    setStartTime(t);
  };

  const save = useAction(async () => {
    const rule = repeat === "special" ? old!.repeats : repeat ? writeRepeat(repeat, from, allDay, zone) : null;
    // Moving all of them moves the first one by as much.
    const whole = !!old?.repeats && part === "all";
    let [starts_at, ends_at] = [starts, ends];
    if (whole) {
      const firstDay = old!.all_day ? utcDay(old!.starts_at) : dayAt(old!.starts_at, old!.time_zone);
      const thisDay = old!.all_day ? utcDay(o!.starts_at) : dayAt(o!.starts_at, old!.time_zone);
      const day = addDays(firstDay, daysBetween(thisDay, from));
      starts_at = allDay ? dayUtc(day) : atTime(day, startTime, zone);
      ends_at = starts_at + (ends - starts);
    }
    const id = old?.id ?? newId<"EventRow">();
    const guest = (p: Person) => old?.guests.find((g) => g.person.address === p.address) ?? { person: p, answer: "Waiting" as const, optional: false };
    const account = start.accounts.find((a) => a.id === start.calendars.find((c) => c.id === calendar)?.account_id) ?? start.accounts.find((a) => a.id === start.preference?.default_account) ?? start.accounts[0];
    const event: EventRow = {
      id, calendar_id: calendar, uid: old?.uid ?? `${id}@twodb`, title: title.trim(), description, location: location.trim(), link: link.trim() || null, all_day: allDay, starts_at, ends_at,
      time_zone: allDay ? "UTC" : zone, repeats: part === "this" && old?.repeats ? null : rule, skipped: old?.skipped ?? [], over_at: rule ? (old?.repeats === rule ? old.over_at : NEVER) : ends_at,
      series_id: old?.series_id ?? null, instead_of: old?.instead_of ?? null, state: old?.state ?? "confirmed", busy, organizer: old?.organizer ?? (guests.length && account ? { name: me.name, address: account.address } : null),
      guests: guests.map(guest), reminders: reminder === "calendar" ? null : reminder ? reminder.split(",").map(Number) : [], edited_at: old?.edited_at ?? 0,
    };
    return host.call("engage.event.save", { event, which: old?.repeats ? which(part, o!.starts_at) : "All", tell_guests: guests.length > 0 && tell });
  }, ["calendar"], old ? "The event was changed." : "The event was created.");

  const setR = (r: Partial<Repeat>) => repeat && repeat !== "special" && setRepeat({ ...repeat, ...r });
  const problem = !calendars.length ? "Create a calendar first." : wrongGuest ? `“${wrongGuest.address}” is no address.` : save.error && messageOf(save.error);
  const custom = REMINDERS.some(([v]) => v === reminder) ? [] : [{ value: reminder, label: "As it was" }];
  return (
    <FormDialog open onOpenChange={onClose} size="lg" title={old ? "Edit event" : "New event"} submitLabel={old ? "Save" : "Create"} busy={save.isPending} submitDisabled={!title.trim() || wrongDay || late || !!wrongGuest || !calendars.length} error={problem} onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}>
      {old?.repeats ? <PartField value={part} onChange={setPart} /> : null}
      <Field label="Title">
        <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={500} autoFocus />
      </Field>
      <Toggle label="Whole day" on={allDay} onChange={setAllDay} />
      <Stack direction="row" gap="md" wrap>
        <Field label="From">
          <Input type="date" span="sm" value={from} onChange={(e) => moveFrom(e.target.value)} />
        </Field>
        {allDay ? null : (
          <Field label="Starts at">
            <Input type="time" span="sm" value={startTime} onChange={(e) => moveStart(e.target.value)} />
          </Field>
        )}
        <Field label="Until">
          <Input type="date" span="sm" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        {allDay ? null : (
          <Field label="Ends at">
            <Input type="time" span="sm" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
          </Field>
        )}
      </Stack>
      {late ? <Text variant="danger">It ends before it starts.</Text> : null}
      {allDay ? null : (
        <Field label="Time zone">
          <Select searchable value={zone} onValueChange={setZone} options={zones(zone)} />
        </Field>
      )}
      {part === "this" && old?.repeats ? null : (
        <>
          <Field label="Repeat">
            <Select
              value={repeat === "special" ? "special" : (repeat?.every ?? "")}
              onValueChange={(v) => setRepeat(v === "" ? null : v === "special" ? "special" : { interval: 1, days: v === "WEEKLY" && isDay(from) ? [weekday(from)] : [], ends: { kind: "never" }, ...(repeat && repeat !== "special" ? { interval: repeat.interval, ends: repeat.ends } : {}), every: v as Every })}
              options={[{ value: "", label: "Never" }, ...Object.entries(EVERY).map(([value, label]) => ({ value, label })), ...(old?.repeats && !known ? [{ value: "special", label: "In the special way it has" }] : [])]}
            />
          </Field>
          {repeat && repeat !== "special" ? (
            <Stack gap="md">
              <Stack direction="row" gap="md" wrap>
                <Field label="How often">
                  <Select span="lg" value={String(repeat.interval)} onValueChange={(v) => setR({ interval: Number(v) })} options={[...new Set([1, 2, 3, 4, 6, 12, repeat.interval])].map((n) => ({ value: String(n), label: n === 1 ? "Each time" : n === 2 ? "Every second time" : `Every ${n} times` }))} />
                </Field>
                <Field label="Ends">
                  <Select span="lg" value={repeat.ends.kind} onValueChange={(k) => setR({ ends: k === "count" ? { kind: "count", count: 10 } : k === "until" ? { kind: "until", day: addDays(isDay(from) ? from : dayAt(Date.now(), here), 90) } : { kind: "never" } })} options={[{ value: "never", label: "Never" }, { value: "until", label: "On a day" }, { value: "count", label: "After some times" }]} />
                </Field>
                {repeat.ends.kind === "until" ? (
                  <Field label="Last day">
                    <Input type="date" span="sm" value={repeat.ends.day} onChange={(e) => isDay(e.target.value) && setR({ ends: { kind: "until", day: e.target.value } })} />
                  </Field>
                ) : null}
                {repeat.ends.kind === "count" ? (
                  <Field label="Times">
                    <Input type="number" span="xs" min={1} max={999} value={repeat.ends.count} onChange={(e) => setR({ ends: { kind: "count", count: Math.min(999, Math.max(1, Number(e.target.value) || 1)) } })} />
                  </Field>
                ) : null}
              </Stack>
              {repeat.every === "WEEKLY" ? (
                <Stack direction="row" gap="xs" wrap role="group" aria-label="Days of the week">
                  {[1, 2, 3, 4, 5, 6, 0].map((n) => {
                    const on = repeat.days.includes(n);
                    return (
                      <Button key={n} type="button" size="sm" variant={on ? "primary" : "secondary"} aria-pressed={on} onClick={() => setR({ days: on ? repeat.days.filter((x) => x !== n) : [...repeat.days, n] })}>
                        {show.weekday(utcDay(dayUtc("2026-01-04") + n * DAY))}
                      </Button>
                    );
                  })}
                </Stack>
              ) : null}
            </Stack>
          ) : null}
        </>
      )}
      <Field label="Calendar">
        <Select value={calendar} disabled={part === "this" && !!old?.repeats} onValueChange={setCalendar} options={calendars.map((c) => ({ value: c.calendar.id, label: c.calendar.name, icon: <ColorDot color={c.color} /> }))} />
      </Field>
      <Field label="Guests">
        <People label="Guests" appearance="box" people={guests} onChange={setGuests} />
      </Field>
      {guests.length ? <Toggle label="Tell the guests by mail" on={tell} onChange={setTell} /> : null}
      <Field label="Place">
        <Input value={location} onChange={(e) => setLocation(e.target.value)} />
      </Field>
      <Field label="Link">
        <Input type="url" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://" />
      </Field>
      <Field label="Notes">
        <Textarea density="compact" value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <Field label="Reminder">
        <Select value={reminder} onValueChange={setReminder} options={[...custom, ...REMINDERS.map(([value, label]) => ({ value, label }))]} />
      </Field>
      <Toggle label="Busy" hint="Others see that you have no time." on={busy} onChange={setBusy} />
    </FormDialog>
  );
}
export const nextHour = (zone: string) => timeField(Math.ceil((Date.now() + MINUTE) / HOUR) * HOUR, zone);
