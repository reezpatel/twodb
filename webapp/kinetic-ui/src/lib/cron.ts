// Schedules as people think of them, for the form. Everything else stays a cron text.
export type Plan =
  | { every: "minutes"; count: number }
  | { every: "hour"; minute: number }
  | { every: "day"; time: string }
  | { every: "week"; time: string; days: number[] }
  | { every: "month"; time: string; day: number };

const whole = (s: string, least: number, most: number) => (/^\d{1,2}$/.test(s) && Number(s) >= least && Number(s) <= most ? Number(s) : undefined);
const two = (n: number) => String(n).padStart(2, "0");

export function readCron(cron: string): Plan | undefined {
  const [m, h, day, month, week, more] = cron.trim().split(/\s+/);
  if (!m || !h || !day || !month || !week || more || month !== "*") return undefined;
  const every = /^\*\/(\d+)$/.exec(m);
  if (h === "*" && day === "*" && week === "*") {
    if (m === "*") return { every: "minutes", count: 1 };
    if (every) return 60 % Number(every[1]) === 0 ? { every: "minutes", count: Number(every[1]) } : undefined;
    const minute = whole(m, 0, 59);
    return minute === undefined ? undefined : { every: "hour", minute };
  }
  const [minute, hour] = [whole(m, 0, 59), whole(h, 0, 23)];
  if (minute === undefined || hour === undefined) return undefined;
  const time = `${two(hour)}:${two(minute)}`;
  if (day === "*" && week === "*") return { every: "day", time };
  if (day === "*") {
    const days = daysOf(week);
    return days && { every: "week", time, days };
  }
  const d = whole(day, 1, 31);
  return week === "*" && d !== undefined ? { every: "month", time, day: d } : undefined;
}
/** 0 is Sunday. */
function daysOf(text: string): number[] | undefined {
  const all = new Set<number>();
  for (const part of text.split(",")) {
    const [from, to, more] = part.split("-");
    const [a, b] = [whole(from ?? "", 0, 7), whole(to ?? from ?? "", 0, 7)];
    if (a === undefined || b === undefined || more !== undefined || b < a) return undefined;
    for (let d = a; d <= b; d++) all.add(d % 7);
  }
  return [...all].sort();
}
export function writeCron(p: Plan): string {
  if (p.every === "minutes") return p.count === 1 ? "* * * * *" : `*/${p.count} * * * *`;
  if (p.every === "hour") return `${p.minute} * * * *`;
  const [h, m] = p.time.split(":").map(Number);
  const at = `${m} ${h}`;
  return p.every === "day" ? `${at} * * *` : p.every === "week" ? `${at} * * ${[...p.days].sort().join(",")}` : `${at} ${p.day} * *`;
}
export const EVERY_MINUTES = [1, 2, 5, 10, 15, 20, 30];
export const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** In words, for the canvas. */
export function saysCron(cron: string): string {
  const p = readCron(cron);
  switch (p?.every) {
    case "minutes":
      return p.count === 1 ? "Every minute" : `Every ${p.count} minutes`;
    case "hour":
      return `Every hour at :${two(p.minute)}`;
    case "day":
      return `Every day at ${p.time}`;
    case "week":
      return `${p.days.join() === "1,2,3,4,5" ? "Working days" : p.days.map((d) => DAYS[d]!.slice(0, 3)).join(", ")} at ${p.time}`;
    case "month":
      return `Day ${p.day} of a month at ${p.time}`;
    default:
      return cron;
  }
}
