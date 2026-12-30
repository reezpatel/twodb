import * as React from "react";
import { cva } from "class-variance-authority";
import { CircleAlert, Info, Pin, Repeat, Square } from "lucide-react";
import { cn } from "../utils";
import { CARD_WIDTH, cardHeight, HEAD, named, waysOf } from "./layout";
import { STATES, StepStateIcon } from "./state";
import type { StepCardContent } from "./types";

const cardVariants = cva("typ-body relative box-border rounded-[10px] border bg-[var(--flow-node,var(--elevation-5))] transition-[border-color,box-shadow]", {
  variants: {
    state: {
      none: "border-ink/20",
      ready: "border-ink/20",
      running: "border-ion-deep",
      waiting: "border-warning",
      done: "border-success",
      failed: "border-destructive",
      skipped: "border-dashed border-ink/20 bg-[var(--flow-node,var(--elevation-3))] typ-hint",
      stopped: "border-ink/40",
    },
    /** `head` is the top of a frame: the frame has the line around it. */
    look: { card: "shadow-sm", head: "rounded-b-none border-0 bg-transparent" },
    selected: { true: "ring-2 ring-ion-deep", false: "" },
  },
  compoundVariants: [{ look: "head", selected: true, class: "ring-0" }],
  defaultVariants: { state: "none", look: "card", selected: false },
});

export interface StepCardProps extends StepCardContent {
  selected?: boolean;
  look?: "card" | "head";
  /** Something at the edge of the card for each way, such as the dot that lines come from. The canvas uses it. */
  atWay?: (way: string | null) => React.ReactNode;
  /** The same at the left edge. */
  atStart?: React.ReactNode;
}

/** What a card says, in words. */
export function stepCardLabel(c: StepCardContent): string {
  const state = STATES[c.state ?? "none"].word;
  return [c.title, c.subtitle, state, c.rounds ? `${c.rounds} rounds` : "", c.pinned ? "pinned data" : "", c.problem ? `${c.problem.stops ? "Problem" : "Hint"}: ${c.problem.text}` : ""].filter(Boolean).join(", ");
}

/** One step: what it is, how it is doing, and its ways out. */
export const StepCard = React.memo(function StepCard({ title, subtitle, icon, state = "none", pinned, problem, rounds, ways, selected = false, look = "card", atWay, atStart }: StepCardProps) {
  const all = waysOf(ways);
  const rows = named(all);
  return (
    <div data-slot="step-card" data-state={state} className={cn(cardVariants({ state, look, selected }))} style={{ width: look === "card" ? CARD_WIDTH : "100%", height: cardHeight(all) }}>
      <div className="flex items-center gap-2.5 px-3" style={{ height: HEAD - 2 }}>
        <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-[7px] bg-ink/[0.06] [&_svg]:size-[18px]">
          {icon ?? <Square />}
        </span>
        <span role="presentation" className="flex min-w-0 flex-1 flex-col">
          <span className="typ-body-bold truncate leading-5 " title={title}>
            {title}
          </span>
          {subtitle ? (
            <span className="typ-caption truncate leading-4 " title={subtitle}>
              {subtitle}
            </span>
          ) : null}
        </span>
        <span className="typ-caption flex shrink-0 flex-col items-end justify-center gap-1 leading-4 ">
          <span role="presentation" className="flex items-center gap-1.5">
            {pinned ? <Mark label="Has pinned data" Sign={Pin} /> : null}
            {problem ? <Mark label={problem.text} Sign={problem.stops ? CircleAlert : Info} tone={problem.stops ? "typ-danger" : "typ-warning"} /> : null}
            <StepStateIcon state={state} />
          </span>
          {rounds !== undefined ? (
            <span role="presentation" className="flex items-center gap-1 tabular-nums" title={rounds === 1 ? "1 round" : `${rounds} rounds`}>
              <Repeat aria-hidden className="size-3" />
              {rounds}
            </span>
          ) : null}
        </span>
      </div>
      {atStart}
      {rows ? (
        <ul aria-label="Ways out">
          {all.map((w) => (
            <li key={w.id ?? ""} className="typ-caption relative flex h-5 items-center justify-end pr-3.5 pl-3 ">
              <span role="presentation" className="truncate" title={w.label ?? w.id ?? undefined}>
                {w.label ?? w.id ?? "then"}
              </span>
              {atWay?.(w.id)}
            </li>
          ))}
        </ul>
      ) : all[0] ? (
        <span role="presentation" className="absolute inset-x-0 top-0" style={{ height: HEAD - 2 }}>
          {atWay?.(all[0].id)}
        </span>
      ) : null}
    </div>
  );
});

function Mark({ label, Sign, tone = "typ-hint" }: { label: string; Sign: typeof Pin; tone?: string }) {
  return (
    <span role="img" aria-label={label} title={label} className={cn("inline-flex", tone)}>
      <Sign aria-hidden className="size-4" />
    </span>
  );
}
