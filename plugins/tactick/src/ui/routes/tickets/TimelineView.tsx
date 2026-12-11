import { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Layers } from "lucide-react";
import { EmptyState, Button, TimelineBar, TimelineMilestone, TimelineRowLabel } from "@twodb/blocks";
import { useProjectCtx } from "../../lib/project-context";
import { useEpics, useMilestones } from "../../lib/queries";
import { addDays, diffDays, formatDate, parseDate, toIsoDate } from "../../lib/format";
import { epicStatusMeta, STATUS_COLORS } from "../../lib/meta";
import type { Ticket } from "../../lib/types";

const ZOOMS = { day: 32, week: 14, month: 5 } as const;
const ROW = 32,
  LABEL_W = 280;

interface Row {
  id: string;
  label: string;
  sub?: string;
  indent: boolean;
  start: Date | null;
  end: Date | null;
  color: string;
  progress?: number;
  to: string;
  kind: "epic" | "ticket";
}

/** Gantt-style view: milestone bands on top, epics with their dated tickets underneath. Click a bar to open it. */
export function TimelineView({ tickets }: { tickets: Ticket[] }) {
  const { project, status } = useProjectCtx();
  const nav = useNavigate();
  const { data: epics = [] } = useEpics(project.key);
  const { data: milestones = [] } = useMilestones(project.key);
  const [zoom, setZoom] = useState<keyof typeof ZOOMS>("week");
  const scroller = useRef<HTMLDivElement>(null);
  const dayW = ZOOMS[zoom];

  const { rows, from, to } = useMemo(() => {
    const dated = tickets.filter((t) => t.startDate || t.dueDate);
    const rows: Row[] = [];
    const ticketRow = (t: Ticket): Row => {
      const s = parseDate(t.startDate) ?? parseDate(t.dueDate)!,
        e = parseDate(t.dueDate) ?? s;
      return {
        id: t.id,
        label: t.title,
        sub: t.identifier,
        indent: true,
        start: s,
        end: e < s ? s : e,
        color: status(t.statusId)?.color ?? STATUS_COLORS.neutral,
        to: `/p/${project.key}/t/${t.identifier}`,
        kind: "ticket",
      };
    };
    for (const e of epics) {
      const kids = dated.filter((t) => t.epicId === e.id);
      const ds = [parseDate(e.startDate), ...kids.map((k) => parseDate(k.startDate) ?? parseDate(k.dueDate))].filter(Boolean) as Date[];
      const de = [parseDate(e.targetDate), ...kids.map((k) => parseDate(k.dueDate) ?? parseDate(k.startDate))].filter(Boolean) as Date[];
      if (!kids.length && !e.startDate && !e.targetDate) continue;
      rows.push({
        id: e.id,
        label: e.title,
        sub: `${e.progress.done}/${e.progress.total}`,
        indent: false,
        start: ds.length ? new Date(Math.min(...ds.map(Number))) : null,
        end: de.length ? new Date(Math.max(...de.map(Number))) : null,
        color: epicStatusMeta(e.status).color,
        progress: e.progress.total ? e.progress.done / e.progress.total : 0,
        to: `/p/${project.key}/epics/${e.id}`,
        kind: "epic",
      });
      kids.forEach((k) => rows.push(ticketRow(k)));
    }
    const loose = dated.filter((t) => !t.epicId || !epics.some((e) => e.id === t.epicId));
    if (loose.length) {
      rows.push({ id: "__none", label: "No epic", indent: false, start: null, end: null, color: STATUS_COLORS.neutral, to: "", kind: "epic" });
      loose.forEach((t) => rows.push(ticketRow(t)));
    }
    const all = [...rows.flatMap((r) => [r.start, r.end]), ...milestones.flatMap((m) => [parseDate(m.startDate), parseDate(m.endDate)]), new Date()].filter(
      Boolean,
    ) as Date[];
    const min = new Date(Math.min(...all.map(Number))),
      max = new Date(Math.max(...all.map(Number)));
    return { rows, from: addDays(min, -7), to: addDays(max, 21) };
  }, [tickets, epics, milestones, status, project.key]);

  if (!rows.length && !milestones.length)
    return (
      <EmptyState
        className="px-6 py-16"
        title="Nothing to plot yet"
        description="Give tickets a start or due date (or epics a start/target date) and they appear here."
      />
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
              {milestones.map((m) => {
                const s = parseDate(m.startDate)!,
                  e = parseDate(m.endDate)!;
                return (
                  <TimelineMilestone
                    key={m.id}
                    onClick={() => nav(`/p/${project.key}/milestones/${m.id}`)}
                    title={`${m.name}: ${formatDate(m.startDate)} – ${formatDate(m.endDate)}`}
                    state={m.state === "active" ? "active" : "idle"}
                    left={x(s)}
                    width={Math.max(dayW, (diffDays(s, e) + 1) * dayW)}
                  >
                    {m.name}
                  </TimelineMilestone>
                );
              })}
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
              <div key={r.kind + r.id} className="flex border-b border-outline/50 hover:bg-stone/60" style={{ height: ROW }}>
                <TimelineRowLabel onClick={() => r.to && nav(r.to)} indent={!!r.indent} labelWidth={LABEL_W}>
                  {!r.indent ? <Layers className="size-3.5 shrink-0 text-ion-deep" /> : null}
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
                      opacity={r.kind === "epic" ? 0.55 : 0.9}
                      progress={r.progress}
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
