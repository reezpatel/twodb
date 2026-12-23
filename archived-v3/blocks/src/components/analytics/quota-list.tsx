import * as React from "react";
import { QuotaBlocks, QuotaBar, QuotaPercentLabel } from "./quota-meter";

export interface QuotaWindow {
  id: string;
  label: string;
  unit: string;
  used: number;
  total: number | null;
  /** ISO timestamp of the window reset. */
  resetAt: string | null;
}

/** Fraction used, if computable. */
export function quotaRatio(q: Pick<QuotaWindow, "unit" | "used" | "total">): number | null {
  if (q.total) return q.used / q.total;
  if (q.unit === "percent") return q.used / 100;
  return null;
}

/** "5m" / "3h" / "2d" until an ISO time. */
export function untilTime(iso: string | null, now = Date.now()): string | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - now;
  if (ms <= 0) return "soon";
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

export function formatQuotaValue(q: Pick<QuotaWindow, "unit" | "used" | "total">, compact = false): string {
  if (q.unit === "percent") return `${Math.round(q.used)}%`;
  if (q.unit === "usd") return `$${q.used.toFixed(2)}${q.total ? ` / $${q.total.toFixed(compact ? 0 : 2)}` : compact ? " left" : ""}`;
  return `${q.used.toLocaleString()}${q.total ? ` / ${q.total.toLocaleString()} ${q.unit}` : ` ${q.unit}`}`;
}

export interface QuotaConnectionEntryProps {
  name: string;
  /** Brand mark for the provider. */
  logo: React.ReactNode;
  providerLabel?: string;
  windows: QuotaWindow[];
}

/** One connection: header (logo, name, worst usage) over its quota windows. */
function QuotaConnectionEntry({ name, logo, providerLabel, windows }: QuotaConnectionEntryProps) {
  const worst = windows.reduce<number | null>((w, q) => {
    const r = quotaRatio(q);
    return r !== null && (w === null || r > w) ? r : w;
  }, null);
  const sorted = [...windows].sort((a, b) => (quotaRatio(b) ?? -1) - (quotaRatio(a) ?? -1));
  return (
    <div data-slot="quota-connection-entry" className="flex shrink-0 flex-col gap-2">
      <div className="flex items-center gap-2">
        {logo}
        <span className="truncate text-[13px] font-semibold text-ink">{name}</span>
        {providerLabel ? <span className="truncate text-[11px] text-ink-muted/80">{providerLabel}</span> : null}
        <span className="ml-auto shrink-0">
          <QuotaPercentLabel ratio={worst}>{worst !== null ? `${Math.round(worst * 100)}% used` : `${windows.length} windows`}</QuotaPercentLabel>
        </span>
      </div>
      <div className="flex flex-col gap-2 border-l border-outline/60 pl-3">
        {sorted.map((q) => {
          const ratio = quotaRatio(q);
          const countdown = untilTime(q.resetAt);
          return (
            <div key={q.id} className="flex flex-col gap-1">
              <div className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate text-[12px] text-ink">{q.label}</span>
                <span className="shrink-0 text-[11px] text-ink-muted tabular-nums">
                  {formatQuotaValue(q, true)}
                  {countdown ? <span className="text-ink-muted/70"> · {countdown}</span> : null}
                </span>
              </div>
              {ratio !== null ? <QuotaBlocks ratio={ratio} /> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Sidebar-style quota rows (bar + reset time); usd with no cap is a balance. */
function QuotaDetailList({ windows }: { windows: QuotaWindow[] }) {
  return (
    <div className="flex flex-col gap-2">
      {windows.map((q) => {
        if (q.unit === "usd" && q.total === null) {
          return (
            <div key={q.id} className="flex items-center justify-between text-[14px]">
              <span className="font-semibold text-ink">{q.label}</span>
              <span className="text-ink-muted tabular-nums">${q.used.toFixed(2)} left</span>
            </div>
          );
        }
        return (
          <div key={q.id}>
            <div className="flex items-center justify-between text-[14px]">
              <span className="font-semibold text-ink">{q.label}</span>
              <span className="text-ink-muted tabular-nums">{formatQuotaValue(q)}</span>
            </div>
            {q.total !== null && q.total > 0 ? (
              <div className="mt-1">
                <QuotaBar size="lg" ratio={q.used / q.total} />
              </div>
            ) : null}
            {q.resetAt ? <p className="mt-1 text-[12px] text-ink-muted">resets {new Date(q.resetAt).toLocaleString()}</p> : null}
          </div>
        );
      })}
    </div>
  );
}

export { QuotaConnectionEntry, QuotaDetailList };
