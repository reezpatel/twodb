export const PLANNER_DAY = 1440;
export const PLANNER_STEP = 15;
export const PLANNER_MIN_DURATION = 30;
export const PLANNER_MAX_DURATION = 480;
export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export type PlannerSegmentKind = "work" | "night" | "off";
export type PlannerStatus = "working" | "early" | "late" | "asleep";
export interface PlannerSegment { from: number; to: number; kind: PlannerSegmentKind }
export interface PlannerPersonTime { workStart?: number; workEnd?: number }
export interface PlannerDay {
  shifts: number[];
  shiftLabels: string[];
  weekday: number;
  label: string;
  now: number | null;
  midnight: number;
}

export const mod = (value: number, divisor: number) => ((value % divisor) + divisor) % divisor;
export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
export const snap = (value: number) => Math.round(value / PLANNER_STEP) * PLANNER_STEP;
export const turn = (from: number, to: number) => mod(to - from + PLANNER_DAY / 2, PLANNER_DAY) - PLANNER_DAY / 2;
export const clock = (minutes: number) => {
  const normalized = mod(Math.round(minutes), PLANNER_DAY);
  return `${String(Math.floor(normalized / 60)).padStart(2, "0")}:${String(normalized % 60).padStart(2, "0")}`;
};

export function offsetOf(timeZone: string, at: Date): number {
  const name = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" }).formatToParts(at).find((part) => part.type === "timeZoneName")?.value ?? "GMT";
  const match = /GMT([+-])(\d{1,2})(?::?(\d{2}))?/.exec(name);
  if (!match) return 0;
  return (match[1] === "-" ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3] ?? 0));
}

export function shiftLabel(shift: number): string {
  if (!shift) return "same time";
  const absolute = Math.abs(shift);
  return `${shift > 0 ? "+" : "−"}${Math.floor(absolute / 60)}h${absolute % 60 ? String(absolute % 60).padStart(2, "0") : ""}`;
}

export function fieldsIn(timeZone: string, at: Date) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", weekday: "short", hourCycle: "h23" }).formatToParts(at);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "0";
  return { year: Number(get("year")), month: Number(get("month")), day: Number(get("day")), minutes: Number(get("hour")) * 60 + Number(get("minute")), weekday: WEEKDAYS.indexOf(get("weekday") as typeof WEEKDAYS[number]) };
}

export function buildPlannerDay<T extends { timeZone: string }>(people: T[], date: Date, today: Date): PlannerDay {
  const reference = people[0]?.timeZone ?? "UTC";
  const fields = fieldsIn(reference, date);
  const noon = new Date(Date.UTC(fields.year, fields.month - 1, fields.day, 12));
  const offset = offsetOf(reference, noon);
  const shifts = people.map((person) => offsetOf(person.timeZone, noon) - offset);
  const current = fieldsIn(reference, today);
  return {
    shifts,
    shiftLabels: shifts.map(shiftLabel),
    weekday: fields.weekday,
    label: new Intl.DateTimeFormat("en-US", { timeZone: reference, weekday: "short", month: "short", day: "numeric" }).format(noon),
    now: current.year === fields.year && current.month === fields.month && current.day === fields.day ? current.minutes : null,
    midnight: Date.UTC(fields.year, fields.month - 1, fields.day) - offset * 60_000,
  };
}

export function kindAt(local: number, start: number, end: number): PlannerSegmentKind {
  const hour = mod(local, PLANNER_DAY) / 60;
  if (hour >= start && hour < end) return "work";
  if (hour >= 22 || hour < 7) return "night";
  return "off";
}

export function segmentsFor(person: PlannerPersonTime, shift = 0): PlannerSegment[] {
  const result: PlannerSegment[] = [];
  for (let minute = 0; minute < PLANNER_DAY; minute += PLANNER_STEP) {
    const kind = kindAt(minute + shift, person.workStart ?? 9, person.workEnd ?? 18);
    const last = result.at(-1);
    if (last?.kind === kind) last.to = minute + PLANNER_STEP;
    else result.push({ from: minute, to: minute + PLANNER_STEP, kind });
  }
  return result;
}

export function statusFor(person: PlannerPersonTime, shift: number, start: number, duration: number): PlannerStatus {
  const workStart = (person.workStart ?? 9) * 60;
  const workEnd = (person.workEnd ?? 18) * 60;
  const local = start + shift;
  const day = Math.floor(local / PLANNER_DAY) * PLANNER_DAY;
  if (local >= day + workStart && local + duration <= day + workEnd) return "working";
  if (kindAt(local, person.workStart ?? 9, person.workEnd ?? 18) === "night") return "asleep";
  return mod(local, PLANNER_DAY) < workStart ? "early" : "late";
}

export function outsideMinutes(person: PlannerPersonTime, shift: number, start: number, duration: number): number {
  let outside = 0;
  for (let minute = start; minute < start + duration; minute += PLANNER_STEP) if (kindAt(minute + shift, person.workStart ?? 9, person.workEnd ?? 18) !== "work") outside += PLANNER_STEP;
  return outside;
}

export function bestStart<T extends PlannerPersonTime>(people: T[], shifts: number[], duration: number): number {
  let best = 0;
  let score = Number.NEGATIVE_INFINITY;
  for (let start = 0; start < PLANNER_DAY; start += PLANNER_STEP) {
    const next = people.reduce((total, person, index) => {
      const shift = shifts[index] ?? 0;
      return total + (statusFor(person, shift, start, duration) === "working" ? 10000 : 0) - outsideMinutes(person, shift, start, duration);
    }, 0);
    if (next > score) { score = next; best = start; }
  }
  return best;
}

export const DIAL_SIZE = 340;
const CENTER = DIAL_SIZE / 2;
const TAU = Math.PI * 2;
export function polar(radius: number, minutes: number): readonly [number, number] {
  const angle = minutes / PLANNER_DAY * TAU;
  return [Math.round((CENTER + radius * Math.sin(angle)) * 100) / 100, Math.round((CENTER - radius * Math.cos(angle)) * 100) / 100];
}
export function dialSlice(inner: number, outer: number, from: number, to: number): string {
  if (to - from >= PLANNER_DAY) return `M ${CENTER} ${CENTER - outer} A ${outer} ${outer} 0 1 1 ${CENTER} ${CENTER + outer} A ${outer} ${outer} 0 1 1 ${CENTER} ${CENTER - outer} M ${CENTER} ${CENTER - inner} A ${inner} ${inner} 0 1 0 ${CENTER} ${CENTER + inner} A ${inner} ${inner} 0 1 0 ${CENTER} ${CENTER - inner} Z`;
  const large = to - from > PLANNER_DAY / 2 ? 1 : 0;
  const [ax, ay] = polar(outer, from);
  const [bx, by] = polar(outer, to);
  const [cx, cy] = polar(inner, to);
  const [dx, dy] = polar(inner, from);
  return `M ${ax} ${ay} A ${outer} ${outer} 0 ${large} 1 ${bx} ${by} L ${cx} ${cy} A ${inner} ${inner} 0 ${large} 0 ${dx} ${dy} Z`;
}
export function ringBounds(index: number, count: number) {
  const width = (134 - 60 - 4 * (count - 1)) / count;
  const outer = 134 - index * (width + 4);
  return { outer, inner: outer - width };
}
