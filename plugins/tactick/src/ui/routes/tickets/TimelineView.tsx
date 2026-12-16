import { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { EmptyState, Button, TimelineBar, TimelineRowLabel } from "@twodb/blocks";
import { useBoardCtx } from "../../lib/board-context";
import { addDays, diffDays, formatDate, parseDate, toIsoDate } from "../../lib/format";
import { STATUS_COLORS } from "../../lib/meta";
import type { Ticket } from "../../lib/types";

const ZOOMS = { day: 32, week: 14, month: 5 } as const;
const ROW = 32,
  LABEL_W = 280;

/** Ticket-only Gantt view. Start/due dates determine each bar; no parent concepts. */
export function TimelineView({ tickets }: { tickets: Ticket[] }) {
  const { board, status } = useBoardCtx();
  const nav = useNavigate();
  const [zoom, setZoom] = useState<keyof typeof ZOOMS>("week");
  const scroller = useRef<HTMLDivElement>(null);
  const dayW = ZOOMS[zoom];
  const { rows, from, to } = useMemo(() => {
    const rows = tickets
      .filter((t) => t.startDate || t.dueDate)
      .map((t) => {
        const start = parseDate(t.startDate) ?? parseDate(t.dueDate)!;
        const due = parseDate(t.dueDate) ?? start;
        return {
          id: t.id,
          label: t.title,
          sub: t.identifier,
          start,
          end: due < start ? start : due,
          color: status(t.statusId)?.color ?? STATUS_COLORS.neutral,
          to: `/b/${board.prefix}/t/${t.identifier}`,
        };
      });
    const all = [...rows.flatMap((r) => [r.start, r.end]), new Date()];
    return { rows, from: addDays(new Date(Math.min(...all.map(Number))), -7), to: addDays(new Date(Math.max(...all.map(Number))), 21) };
  }, [tickets, status, board.prefix]);
  if (!rows.length)
    return (
      <EmptyState className="px-6 py-16" title="Nothing to plot yet" description="Give tickets a start or due date and they will appear on the timeline." />
    );
  const days = diffDays(from, to);
  const x = (d: Date) => diffDays(from, d) * dayW;
  const todayX = x(new Date());
  const months: { label: string; left: number; width: number }[] = [];
  for (let d = new Date(from.getFullYear(), from.getMonth(), 1); d <= to; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    const next = new Date(d.getFullYear(), d.getMonth() + 1, 1);
    months.push({
      label: d.toLocaleString(undefined, { month: "short", year: "numeric" }),
      left: Math.max(0, x(d)),
      width: (Math.min(diffDays(from, next), days) - Math.max(0, diffDays(from, d))) * dayW,
    });
  }
  const width = days * dayW;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b border-outline px-4 py-1.5 text-xs">
        {(Object.keys(ZOOMS) as (keyof typeof ZOOMS)[]).map((z) => (
          <Button key={z} size="xs" variant={zoom === z ? "subtle" : "muted"} onClick={() => setZoom(z)}>
            {z}
          </Button>
        ))}
        <Button size="xs" variant="muted" onClick={() => scroller.current?.scrollTo({ left: Math.max(0, todayX - 200), behavior: "smooth" })}>
          Today
        </Button>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-auto">
        <div style={{ width: width + LABEL_W }} className="relative">
          {/* header */}
          <div className="sticky top-0 z-20 flex h-14 border-b border-outline bg-paper">
            <div className="sticky left-0 z-30 shrink-0 border-r border-outline bg-paper" style={{ width: LABEL_W }} />
            <div className="relative" style={{ width }}>
              {months.map((m) => (
                <div
                  key={m.label}
                  className="absolute top-0 h-7 truncate border-l border-outline px-2 text-xs leading-7 text-ink-muted"
                  style={{ left: m.left, width: m.width }}
                >
                  {m.label}
                </div>
              ))}
            </div>
          </div>
          {/* rows */}
          <div className="relative">
            <div
              className="pointer-events-none absolute top-0 bottom-0 z-10 w-px bg-pin"
              style={{ left: LABEL_W + todayX }}
              title={`Today ${toIsoDate(new Date())}`}
            />
            {rows.map((r) => (
              <div key={r.id} className="flex border-b border-outline/50 hover:bg-stone/60" style={{ height: ROW }}>
                <TimelineRowLabel onClick={() => nav(r.to)} indent={false} labelWidth={LABEL_W}>
                  {r.sub ? <span className="shrink-0 font-mono text-xs text-ink-muted">{r.sub}</span> : null}
                  <span className="truncate">{r.label}</span>
                </TimelineRowLabel>
                <div className="relative" style={{ width }}>
                  {r.start && r.end ? (
                    <TimelineBar
                      onClick={() => nav(r.to)}
                      title={`${r.label}: ${formatDate(toIsoDate(r.start))} – ${formatDate(toIsoDate(r.end))}`}
                      left={x(r.start)}
                      width={Math.max(dayW, (diffDays(r.start, r.end) + 1) * dayW)}
                      color={r.color}
                      opacity={0.9}
                    />
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
