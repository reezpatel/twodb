import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Activity, ArrowRight, Terminal } from "lucide-react";
import { Badge, type BadgeTone } from "../design-elements/atoms/badge/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card/card";
import { StatusDot } from "../analytics/stat-widget";

/** Compact intro bar with title, copy and primary actions. */
function HeroCard({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <section data-slot="hero-card" className="flex flex-wrap items-center justify-between gap-4 rounded-[10px] bg-card px-5 py-4">
      <div className="min-w-0 max-w-xl">
        {eyebrow ? (
          <div className="mb-1 flex items-center gap-1.5 font-sans text-[11px] font-medium tracking-wide text-ink-muted uppercase [&_svg]:size-3.5 [&_svg]:stroke-1">
            <Activity aria-hidden /> {eyebrow}
          </div>
        ) : null}
        <h2 className="font-sans text-lg font-medium tracking-tight text-ink">{title}</h2>
        {description ? <p className="mt-0.5 text-[13px] font-light text-ink-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex gap-2">{actions}</div> : null}
    </section>
  );
}

const iconVariants = cva("grid size-9 shrink-0 place-items-center rounded-md [&_svg]:size-[18px] [&_svg]:stroke-[1.5]", {
  variants: {
    tone: { success: "bg-success/10 text-success", info: "bg-info/10 text-info", warning: "bg-warning/10 text-warning", danger: "bg-destructive/10 text-destructive", neutral: "bg-elevation-3 text-ink-muted" },
  },
  defaultVariants: { tone: "neutral" },
});

const sparkVariants = cva("shrink-0", {
  variants: { tone: { success: "text-success", info: "text-info", warning: "text-warning", danger: "text-destructive", neutral: "text-ink-muted" } },
  defaultVariants: { tone: "neutral" },
});

/** Tiny inline trend line. Pass at least two numbers. */
function Sparkline({ values, tone, width = 72, height = 24 }: { values: number[]; tone?: VariantProps<typeof sparkVariants>["tone"]; width?: number; height?: number }) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const step = width / (values.length - 1);
  const pts = values.map((v, i) => `${(i * step).toFixed(1)},${(height - 2 - ((v - min) / span) * (height - 4)).toFixed(1)}`).join(" ");
  return (
    <svg aria-hidden width={width} height={height} viewBox={`0 0 ${width} ${height}`} className={sparkVariants({ tone })} fill="none">
      <polyline points={pts} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export interface SummaryCardProps extends VariantProps<typeof iconVariants> {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
  detail?: React.ReactNode;
  /** Recent values, oldest first; draws a small trend line. */
  trend?: number[];
  onClick?: () => void;
}

/** Clickable KPI card. */
function SummaryCard({ icon, label, value, detail, tone, trend, onClick }: SummaryCardProps) {
  return (
    <button
      type="button"
      data-slot="summary-card"
      onClick={onClick}
      className="group grid gap-3 rounded-[10px] bg-card p-4 text-left outline-none transition-colors hover:bg-elevation-3 focus-visible:outline-2 focus-visible:outline-ion-deep"
    >
      <span className="flex items-center gap-3">
        <span className={iconVariants({ tone })}>{icon}</span>
        <small className="min-w-0 flex-1 truncate text-[12px] font-light text-ink-muted">{label}</small>
        <ArrowRight aria-hidden className="size-4 shrink-0 stroke-1 text-ink-muted transition-transform group-hover:translate-x-0.5" />
      </span>
      <span className="flex items-end justify-between gap-3">
        <span className="grid min-w-0 gap-1">
          <strong className="text-2xl leading-none font-medium text-ink tabular-nums">{value}</strong>
          {detail ? <span className="truncate text-[12px] font-light text-ink-muted">{detail}</span> : null}
        </span>
        {trend ? <Sparkline values={trend} tone={tone} /> : null}
      </span>
    </button>
  );
}

/** Titled panel with description and optional header action. */
function DispatchPanel({ title, description, action, children }: { title: string; description?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card data-slot="panel" className="border-transparent">
      <CardHeader className="flex-row items-start justify-between">
        <div className="grid gap-1">
          <CardTitle className="text-[14px] font-medium leading-5">{title}</CardTitle>
          {description ? <CardDescription className="text-[12px] font-light leading-4">{description}</CardDescription> : null}
        </div>
        {action}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

export interface RecentItem {
  id: string;
  title: string;
  subtitle: string;
  statusLabel: string;
  statusTone: BadgeTone;
  /** Runner the job ran on; shown as a small chip. */
  runner?: string;
  /** Already formatted, e.g. "1m 12s". */
  duration?: string;
}

const STATUS_DOT: Record<BadgeTone, "ok" | "warn" | "err" | "idle"> = { success: "ok", info: "ok", warning: "warn", danger: "err", neutral: "idle", solid: "idle" };

/** Clickable list of recent items with status dot, runner chip and duration; empty state with CTA. */
function RecentList({
  items,
  onOpen,
  emptyTitle,
  emptyText,
  emptyAction,
}: {
  items: RecentItem[];
  onOpen: (id: string) => void;
  emptyTitle: string;
  emptyText: string;
  emptyAction?: React.ReactNode;
}) {
  if (!items.length)
    return (
      <div className="flex flex-col items-center gap-2 py-8 text-center">
        <Terminal aria-hidden className="size-6 stroke-1 text-ink-muted" />
        <strong className="text-sm font-medium text-ink">{emptyTitle}</strong>
        <p className="text-xs font-light text-ink-muted">{emptyText}</p>
        {emptyAction}
      </div>
    );
  return (
    <ul className="grid gap-0.5">
      {items.map((i) => (
        <li key={i.id}>
          <button
            type="button"
            onClick={() => onOpen(i.id)}
            className="flex w-full items-center gap-3 rounded-sm px-1 py-2 text-left outline-none hover:bg-elevation-3 focus-visible:outline-2 focus-visible:outline-ion-deep"
          >
            <StatusDot tone={STATUS_DOT[i.statusTone]} pulse={i.statusLabel === "running"} />
            <span className="grid min-w-0 flex-1 gap-0">
              <strong className="truncate font-mono text-[12px] font-normal leading-4 text-ink">{i.title}</strong>
              <small className="text-[11px] font-light leading-4 text-ink-muted">{i.subtitle}</small>
            </span>
            {i.runner ? <Badge size="sm" font="mono">{i.runner}</Badge> : null}
            {i.duration ? <span className="hidden font-mono text-[11px] text-ink-muted tabular-nums sm:inline">{i.duration}</span> : null}
            <Badge size="sm" tone={i.statusTone}>{i.statusLabel}</Badge>
          </button>
        </li>
      ))}
    </ul>
  );
}

export interface QuickAction {
  id: string;
  icon: React.ReactNode;
  title: string;
  description: string;
  onClick: () => void;
}

function QuickActions({ actions }: { actions: QuickAction[] }) {
  return (
    <div className="grid gap-2">
      {actions.map((a) => (
        <button
          key={a.id}
          type="button"
          onClick={a.onClick}
          className="flex items-center gap-3 rounded-[10px] bg-elevation-3 p-3 text-left outline-none hover:bg-elevation-4 focus-visible:outline-2 focus-visible:outline-ion-deep"
        >
          <span className="grid size-8 place-items-center rounded-md bg-elevation-4 text-ink-muted [&_svg]:size-4 [&_svg]:stroke-[1.5]">{a.icon}</span>
          <div className="min-w-0 flex-1">
            <strong className="block text-[13px] font-medium text-ink">{a.title}</strong>
            <small className="text-xs font-light text-ink-muted">{a.description}</small>
          </div>
          <ArrowRight aria-hidden className="size-4 stroke-1 text-ink-muted" />
        </button>
      ))}
    </div>
  );
}

function CapacityNote({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <div className="mt-3 flex items-center gap-2 text-[12px] text-ink-muted">
      <StatusDot tone={ok ? "ok" : "idle"} />
      {children}
    </div>
  );
}

export interface RunnerHealthItem {
  id: string;
  name: string;
  status: "online" | "offline";
  /** Already formatted, e.g. "Just now". */
  lastSeen: string;
}

/** Compact list of runners with live status, for the overview. */
function RunnerHealth({ runners, onOpen, emptyText = "No runners registered yet." }: { runners: RunnerHealthItem[]; onOpen?: (id: string) => void; emptyText?: string }) {
  if (!runners.length) return <p className="py-4 text-center text-xs font-light text-ink-muted">{emptyText}</p>;
  return (
    <ul className="grid gap-0.5">
      {runners.map((r) => (
        <li key={r.id}>
          <button
            type="button"
            onClick={() => onOpen?.(r.id)}
            className="flex w-full items-center gap-3 rounded-sm px-1 py-2 text-left outline-none hover:bg-elevation-3 focus-visible:outline-2 focus-visible:outline-ion-deep"
          >
            <StatusDot tone={r.status === "online" ? "ok" : "idle"} pulse={r.status === "online"} />
            <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-ink">{r.name}</span>
            <span className="text-[11px] font-light text-ink-muted">{r.lastSeen}</span>
            <Badge size="sm" tone={r.status === "online" ? "success" : "neutral"}>{r.status}</Badge>
          </button>
        </li>
      ))}
    </ul>
  );
}

export { HeroCard, SummaryCard, Sparkline, DispatchPanel, RecentList, RunnerHealth, QuickActions, CapacityNote };
