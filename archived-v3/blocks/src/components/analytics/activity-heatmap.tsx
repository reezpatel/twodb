import { cva } from "class-variance-authority";

export interface DailyCalls {
  /** `YYYY-MM-DD` */
  day: string;
  calls: number;
  completed: number;
  failed: number;
}

const cellVariants = cva("aspect-square rounded-[2.5px]", {
  variants: { level: { none: "bg-ink/[0.06]", l1: "bg-info/20", l2: "bg-info/35", l3: "bg-info/55", l4: "bg-info/85", failed: "bg-destructive/60" } },
});

function levelFor(calls: number, peak: number) {
  if (calls === 0) return "none" as const;
  const r = calls / peak;
  return r > 0.75 ? "l4" : r > 0.5 ? "l3" : r > 0.25 ? "l2" : "l1";
}

export interface ActivityHeatmapProps {
  buckets: DailyCalls[];
  /** Columns (weeks) to render, default 53. */
  weeks?: number;
}

/** GitHub-style 7×N grid of daily volume; failed-only days are marked red. */
function ActivityHeatmap({ buckets, weeks = 53 }: ActivityHeatmapProps) {
  const byDay = new Map<string, DailyCalls>();
  for (const b of buckets) {
    const e = byDay.get(b.day) ?? { day: b.day, calls: 0, completed: 0, failed: 0 };
    e.calls += b.calls;
    e.completed += b.completed;
    e.failed += b.failed;
    byDay.set(b.day, e);
  }
  const total = [...byDay.values()].reduce((a, e) => a + e.calls, 0);
  const failed = [...byDay.values()].reduce((a, e) => a + e.failed, 0);
  const peak = Math.max(1, ...[...byDay.values()].map((e) => e.calls));

  const today = new Date();
  const startOfYear = new Date(Date.UTC(today.getUTCFullYear(), 0, 1));
  const todayIdx = Math.floor((today.getTime() - startOfYear.getTime()) / 86400000);
  const startIdx = Math.max(0, todayIdx - (weeks * 7 - 1));
  const days: { iso: string; entry?: DailyCalls }[] = [];
  for (let i = startIdx; i <= todayIdx; i++) {
    const iso = new Date(startOfYear.getTime() + i * 86400000).toISOString().slice(0, 10);
    days.push({ iso, entry: byDay.get(iso) });
  }
  const cols = Math.ceil(days.length / 7);
  const marks = days.map((d, i) => {
    const date = new Date(d.iso);
    return { col: Math.floor(i / 7), label: date.toLocaleString("en", { month: "short" }), first: date.getUTCDate() <= 7 };
  });

  return (
    <div data-slot="activity-heatmap">
      <div className="mb-1 hidden gap-[3px] px-[13px] text-[10px] text-ink-muted sm:grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))` }}>
        {Array.from({ length: cols }, (_, col) => (
          <span key={col}>{marks.find((m) => m.col === col && m.first)?.label ?? ""}</span>
        ))}
      </div>
      <div
        role="img"
        aria-label={`Daily calls over the past year: ${total} total, ${failed} failed. Busiest day had ${peak} calls.`}
        className="grid gap-[3px]"
        style={{ gridTemplateRows: "repeat(7, minmax(0,1fr))", gridAutoFlow: "column", gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))` }}
      >
        {days.map((d) => (
          <span
            key={d.iso}
            title={d.entry ? `${d.iso} · ${d.entry.calls} calls${d.entry.failed ? ` · ${d.entry.failed} failed` : ""}` : `${d.iso} · no calls`}
            className={cellVariants({ level: d.entry && d.entry.completed === 0 && d.entry.failed > 0 ? "failed" : levelFor(d.entry?.calls ?? 0, peak) })}
          />
        ))}
      </div>
    </div>
  );
}

/** Totals for a bucket list (for headers). */
export function summarizeCalls(buckets: DailyCalls[]) {
  return { total: buckets.reduce((a, b) => a + b.calls, 0), failed: buckets.reduce((a, b) => a + b.failed, 0) };
}

export { ActivityHeatmap };
