import { Badge, Meter } from "@twodb/blocks";
import type { Connection, QuotaInfo } from "../api/tworouter.ts";
import { time } from "../parts/data.ts";

const short = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
export const count = (n: number) => short.format(n);
export const usd = (n: number) => new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: n && n < 1 ? 4 : 2 }).format(n);
export const seconds = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

export function StateBadge({ of }: { of: Connection }) {
  if (of.state === "works") return <Badge size="sm" tone="success">Works</Badge>;
  if (of.state === "needs_sign_in") return <Badge size="sm" tone="warning">Sign in again</Badge>;
  if (of.state === "failed") return <Badge size="sm" tone="danger">Does not work</Badge>;
  return <Badge size="sm">Not tested</Badge>;
}

export function QuotaMeter({ of: q }: { of: QuotaInfo }) {
  const amount = (n: number) => (q.unit === "usd" ? usd(n) : q.unit === "percent" ? `${Math.round(n)}%` : count(n));
  const part = q.used !== null && q.limit ? q.used / q.limit : undefined;
  const value = part === undefined ? `${amount(q.left ?? 0)} left` : q.unit === "percent" ? `${amount(q.used!)} used` : `${amount(q.used!)} of ${amount(q.limit!)}`;
  return <Meter label={q.name} part={part} value={value} tone={part === undefined || part < 0.7 ? "success" : part < 0.9 ? "warning" : "danger"} hint={q.resets ? `Starts again ${time(q.resets)}` : undefined} />;
}
