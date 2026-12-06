/**
 * Recurrence engine — a compact RRULE subset, no external dep (ported unchanged from apps/twodoo).
 *
 * Stored rule format (text column task.recurrence_rule):
 *   FREQ=DAILY|WEEKLY|MONTHLY;INTERVAL=n;BYDAY=MO,TU,...;COUNT=n;UNTIL=ISO-date
 *
 * Expansion is naive local-time date arithmetic (matches TickTick behaviour for typical personal
 * rules; DST edge cases shift an hour at most).
 */

export interface RecurrenceRule {
  freq: "DAILY" | "WEEKLY" | "MONTHLY";
  interval: number;
  byDay: number[]; // 0=Sun … 6=Sat, WEEKLY only
  count: number | null;
  until: string | null; // YYYY-MM-DD inclusive
}

const DAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

export function parseRule(rule: string | null | undefined): RecurrenceRule | null {
  if (!rule) return null;
  const out: RecurrenceRule = { freq: "DAILY", interval: 1, byDay: [], count: null, until: null };
  for (const part of rule.split(";")) {
    const [k, v] = part.split("=");
    if (!k || v === undefined) continue;
    switch (k.toUpperCase()) {
      case "FREQ": {
        const f = v.toUpperCase();
        if (f === "DAILY" || f === "WEEKLY" || f === "MONTHLY") out.freq = f;
        break;
      }
      case "INTERVAL":
        out.interval = Math.max(1, Number(v) || 1);
        break;
      case "BYDAY": {
        const days = v
          .split(",")
          .map((d) => DAY_NAMES.indexOf(d.trim().toLowerCase().slice(0, 3)))
          .filter((d) => d >= 0);
        if (days.length) out.byDay = [...new Set(days)].sort();
        break;
      }
      case "COUNT":
        out.count = Math.max(1, Number(v) || 1);
        break;
      case "UNTIL":
        out.until = v.slice(0, 10);
        break;
    }
  }
  return out;
}

/** Next occurrence strictly after `from`, same local time-of-day. */
export function nextOccurrence(ruleStr: string | null | undefined, from: Date): Date | null {
  const rule = parseRule(ruleStr);
  if (!rule) return null;
  if (rule.until && startOfDay(from) > new Date(`${rule.until}T23:59:59`)) return null;

  const d = new Date(from.getTime());
  const hour = d.getHours();
  const minute = d.getMinutes();
  const second = d.getSeconds();

  const reset = (candidate: Date) => {
    candidate.setHours(hour, minute, second, 0);
    return candidate;
  };

  if (rule.freq === "DAILY") {
    d.setDate(d.getDate() + rule.interval);
    return reset(d);
  }

  if (rule.freq === "WEEKLY") {
    if (rule.byDay.length) {
      for (let i = 1; i <= 7 * rule.interval + 7; i++) {
        const cand = new Date(d.getTime());
        cand.setDate(cand.getDate() + i);
        if (rule.byDay.includes(cand.getDay())) {
          if (rule.interval === 1 || weeksBetween(d, cand) % rule.interval === 0) return reset(cand);
        }
      }
      return null;
    }
    d.setDate(d.getDate() + 7 * rule.interval);
    return reset(d);
  }

  // MONTHLY: same day-of-month, interval months apart.
  d.setMonth(d.getMonth() + rule.interval);
  return reset(d);
}

/** Apply COUNT/UNTIL limits: can this completed instance still spawn a next one? */
export function canRecur(ruleStr: string | null | undefined, completedCount: number): boolean {
  const rule = parseRule(ruleStr);
  if (!rule) return false;
  if (rule.count != null && completedCount >= rule.count) return false;
  return true;
}

function weeksBetween(a: Date, b: Date): number {
  const sunA = startOfDay(a).getTime() - a.getDay() * 86400000;
  const sunB = startOfDay(b).getTime() - b.getDay() * 86400000;
  return Math.round((sunB - sunA) / (7 * 86400000));
}

export function startOfDay(d: Date): Date {
  const out = new Date(d.getTime());
  out.setHours(0, 0, 0, 0);
  return out;
}

/** Local-day boundaries of each smart list relative to `now`. */
export function smartRanges(now: Date, smart?: SmartList): { start: Date; end: Date; includeOverdue: boolean } | null {
  if (!smart || smart === "all" || smart === "completed") return null;
  const sod = (d: Date) => {
    const c = new Date(d.getTime());
    c.setHours(0, 0, 0, 0);
    return c;
  };
  const eod = (d: Date) => {
    const c = new Date(d.getTime());
    c.setHours(23, 59, 59, 999);
    return c;
  };
  const today = sod(now);
  switch (smart) {
    case "today":
      return { start: today, end: eod(now), includeOverdue: true };
    case "tomorrow": {
      const t = new Date(today.getTime());
      t.setDate(t.getDate() + 1);
      return { start: t, end: eod(t), includeOverdue: false };
    }
    case "week": {
      // Monday-start week (TickTick default)
      const monday = new Date(today.getTime());
      monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
      const sunday = new Date(monday.getTime());
      sunday.setDate(sunday.getDate() + 6);
      return { start: monday, end: eod(sunday), includeOverdue: true };
    }
    case "month": {
      const first = new Date(today.getFullYear(), today.getMonth(), 1);
      const last = new Date(today.getFullYear(), today.getMonth() + 1, 0, 23, 59, 59, 999);
      return { start: first, end: last, includeOverdue: true };
    }
  }
}

export type SmartList = "today" | "tomorrow" | "week" | "month" | "all" | "completed";

export function toDayKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
