import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Activity, ArrowRight, Terminal } from "lucide-react";
import { Badge, type BadgeTone } from "../ui/badge/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card/card";
import { StatusDot } from "../analytics/stat-widget";

/** Gradient intro card with title, copy and primary actions. */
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
    <section data-slot="hero-card" className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-outline bg-stone p-6">
      <div className="min-w-0 max-w-xl">
        {eyebrow ? (
          <div className="mb-2 flex items-center gap-1.5 font-sans text-[11px] font-semibold tracking-wide text-ink-muted uppercase [&_svg]:size-3.5">
            <Activity aria-hidden /> {eyebrow}
          </div>
        ) : null}
        <h2 className="font-sans text-xl font-semibold tracking-tight text-ink">{title}</h2>
        {description ? <p className="mt-1 text-sm text-ink-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex gap-2">{actions}</div> : null}
    </section>
  );
}

const iconVariants = cva("grid size-10 shrink-0 place-items-center rounded-lg [&_svg]:size-5", {
  variants: {
    tone: { success: "bg-success/10 text-success", info: "bg-info/10 text-info", warning: "bg-warning/10 text-warning", neutral: "bg-stone text-ink-muted" },
  },
  defaultVariants: { tone: "neutral" },
});

export interface SummaryCardProps extends VariantProps<typeof iconVariants> {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
  detail?: React.ReactNode;
  onClick?: () => void;
}

/** Clickable KPI card. */
function SummaryCard({ icon, label, value, detail, tone, onClick }: SummaryCardProps) {
  return (
    <button
      type="button"
      data-slot="summary-card"
      onClick={onClick}
      className="flex items-center gap-4 rounded-xl border border-outline bg-card p-4 text-left outline-none transition-colors hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep"
    >
      <span className={iconVariants({ tone })}>{icon}</span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <small className="text-[12px] text-ink-muted">{label}</small>
        <strong className="text-2xl leading-none font-semibold text-ink tabular-nums">{value}</strong>
        {detail ? <span className="text-[12px] text-ink-muted">{detail}</span> : null}
      </span>
      <ArrowRight aria-hidden className="size-4 text-ink-muted" />
    </button>
  );
}

/** Titled panel with description and optional header action. */
function DispatchPanel({ title, description, action, children }: { title: string; description?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card data-slot="panel">
      <CardHeader className="flex-row items-start justify-between">
        <div>
          <CardTitle>{title}</CardTitle>
          {description ? <CardDescription>{description}</CardDescription> : null}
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
}

/** Clickable list of recent items with status badge; empty state with CTA. */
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
        <Terminal aria-hidden className="size-6 text-ink-muted" />
        <strong className="text-sm text-ink">{emptyTitle}</strong>
        <p className="text-xs text-ink-muted">{emptyText}</p>
        {emptyAction}
      </div>
    );
  return (
    <ul className="grid gap-1">
      {items.map((i) => (
        <li key={i.id}>
          <button
            type="button"
            onClick={() => onOpen(i.id)}
            className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep"
          >
            <span className="grid size-8 shrink-0 place-items-center rounded-md bg-stone text-ink-muted">
              <Terminal aria-hidden className="size-4" />
            </span>
            <span className="grid min-w-0 flex-1">
              <strong className="truncate font-mono text-[13px] text-ink">{i.title}</strong>
              <small className="text-[11px] text-ink-muted">{i.subtitle}</small>
            </span>
            <Badge tone={i.statusTone}>{i.statusLabel}</Badge>
            <ArrowRight aria-hidden className="size-3.5 text-ink-muted" />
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
          className="flex items-center gap-3 rounded-lg border border-outline p-3 text-left outline-none hover:bg-stone focus-visible:outline-2 focus-visible:outline-ion-deep"
        >
          <span className="grid size-8 place-items-center rounded-md bg-stone text-ink-muted [&_svg]:size-4">{a.icon}</span>
          <div className="min-w-0 flex-1">
            <strong className="block text-sm text-ink">{a.title}</strong>
            <small className="text-xs text-ink-muted">{a.description}</small>
          </div>
          <ArrowRight aria-hidden className="size-4 text-ink-muted" />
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

export { HeroCard, SummaryCard, DispatchPanel, RecentList, QuickActions, CapacityNote };
