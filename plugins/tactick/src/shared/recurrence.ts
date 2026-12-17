export type RecurrenceFrequency = "DAILY" | "WEEKLY" | "MONTHLY";
export interface RecurrenceRule {
  freq: RecurrenceFrequency;
  interval: number;
  byDay: number[];
  count: number | null;
  until: string | null;
}

const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const DAY_ALIASES = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const weekdayNumber = (value: string): number => {
  const normalized = value.trim().toUpperCase();
  const short = DAYS.indexOf(normalized.slice(0, 2));
  return short >= 0 ? short : DAY_ALIASES.indexOf(normalized.slice(0, 3));
};

export function toDayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
export function fromDayKey(value: string): Date {
  return new Date(`${value}T12:00:00`);
}
export function addDays(value: string, count: number): string {
  const date = fromDayKey(value);
  date.setDate(date.getDate() + count);
  return toDayKey(date);
}

export function parseRecurrence(value: string | null | undefined): RecurrenceRule | null {
  if (!value) return null;
  const rule: RecurrenceRule = { freq: "DAILY", interval: 1, byDay: [], count: null, until: null };
  for (const part of value.split(";")) {
    const [key, raw] = part.split("=");
    if (!key || raw === undefined) continue;
    switch (key.toUpperCase()) {
      case "FREQ":
        if (["DAILY", "WEEKLY", "MONTHLY"].includes(raw.toUpperCase())) rule.freq = raw.toUpperCase() as RecurrenceFrequency;
        break;
      case "INTERVAL":
        rule.interval = Math.max(1, Number(raw) || 1);
        break;
      case "BYDAY":
        rule.byDay = [...new Set(raw.split(",").map(weekdayNumber).filter((day) => day >= 0))].sort();
        break;
      case "COUNT":
        rule.count = Math.max(1, Number(raw) || 1);
        break;
      case "UNTIL":
        rule.until = raw.slice(0, 10);
        break;
    }
  }
  return rule;
}

/** Next local calendar date strictly after the supplied YYYY-MM-DD anchor. */
export function nextRecurrence(value: string | null | undefined, anchor: string): string | null {
  const rule = parseRecurrence(value);
  if (!rule) return null;
  if (rule.freq === "DAILY") return addDays(anchor, rule.interval);
  if (rule.freq === "MONTHLY") {
    const date = fromDayKey(anchor);
    date.setMonth(date.getMonth() + rule.interval);
    return toDayKey(date);
  }
  if (!rule.byDay.length) return addDays(anchor, 7 * rule.interval);
  const start = fromDayKey(anchor);
  const startWeek = start.getTime() - ((start.getDay() + 6) % 7) * 86_400_000;
  for (let offset = 1; offset <= 7 * rule.interval + 7; offset += 1) {
    const date = fromDayKey(anchor);
    date.setDate(date.getDate() + offset);
    const week = date.getTime() - ((date.getDay() + 6) % 7) * 86_400_000;
    if (rule.byDay.includes(date.getDay()) && Math.round((week - startWeek) / (7 * 86_400_000)) % rule.interval === 0) return toDayKey(date);
  }
  return null;
}

export function canRecur(value: string | null | undefined, completedCount: number): boolean {
  const rule = parseRecurrence(value);
  return !!rule && (rule.count == null || completedCount < rule.count);
}

export function describeRecurrence(value: string | null | undefined): string | null {
  const rule = parseRecurrence(value);
  if (!rule) return null;
  const every = rule.interval === 1 ? "Every" : `Every ${rule.interval}`;
  if (rule.freq === "DAILY") return rule.interval === 1 ? "Daily" : `${every} days`;
  if (rule.freq === "MONTHLY") return rule.interval === 1 ? "Monthly" : `${every} months`;
  if (rule.byDay.length) return `${every === "Every" ? "Every" : every} ${rule.byDay.map((day) => DAYS[day]).join(", ")}`;
  return rule.interval === 1 ? "Weekly" : `${every} weeks`;
}

export interface SmartRange {
  after: string | null;
  before: string | null;
}
/** Due-date based ranges. Today includes overdue; larger ranges include the current period only. */
export function smartRange(now: Date, smart: "today" | "tomorrow" | "week" | "month" | "all" | "completed"): SmartRange | null {
  const today = toDayKey(now);
  if (smart === "today") return { after: null, before: today };
  if (smart === "tomorrow") {
    const tomorrow = addDays(today, 1);
    return { after: tomorrow, before: tomorrow };
  }
  if (smart === "week") {
    const monday = addDays(today, -((now.getDay() + 6) % 7));
    return { after: monday, before: addDays(monday, 6) };
  }
  if (smart === "month") {
    const first = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
    const last = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return { after: first, before: toDayKey(last) };
  }
  return null;
}
