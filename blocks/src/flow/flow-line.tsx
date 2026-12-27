import * as React from "react";
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type Edge, type EdgeProps } from "@xyflow/react";
import { Plus } from "lucide-react";
import { cn } from "../utils";
import type { FlowLine } from "./layout";
import { Calls } from "./flow-nodes";

export type LineEdge = Edge<{ line: FlowLine; label: string; /** A `+` is offered */ add: boolean; lost: boolean; z: number }, "line">;

const TONES = {
  idle: "stroke-ink/40 stroke-[1.5]",
  taken: "stroke-success stroke-[2.5]",
  running: "stroke-ion-deep stroke-[2.5] [stroke-dasharray:6_4] motion-safe:animate-[dashdraw_0.6s_linear_infinite]",
  skipped: "stroke-ink/20 stroke-[1.5] [stroke-dasharray:3_4]",
};
export const LineOnCanvas = React.memo(function LineOnCanvas({ id, data, selected, ...at }: EdgeProps<LineEdge>) {
  const calls = React.useContext(Calls)!;
  const { line, label, add, lost, z } = data!;
  const state = line.state ?? "idle";
  const [path, x, y] = getBezierPath(at);
  return (
    <>
      <BaseEdge id={id} path={path} interactionWidth={18} className={cn(TONES[state], lost && "stroke-destructive [stroke-dasharray:3_4]", selected && "stroke-ion-deep stroke-[3]")} />
      {label || add ? (
        <EdgeLabelRenderer>
          <span className="group/line pointer-events-auto absolute flex items-center gap-1" style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)`, zIndex: z }}>
            {label ? (
              <span
                data-line={id}
                className={cn(
                  "max-w-32 truncate rounded-full border bg-elevation-2 px-2 py-px font-sans text-[11px] leading-4 text-ink-muted",
                  { idle: "border-ink/15", taken: "border-success text-success", running: "border-ion-deep text-ion-deep", skipped: "border-ink/15" }[state],
                  lost && "border-destructive text-destructive",
                  selected && "border-ion-deep text-ion-deep",
                )}
                title={label}
              >
                {label}
              </span>
            ) : null}
            {add ? (
              <button
                type="button"
                tabIndex={-1}
                aria-label="Add a step on this line"
                title="Add a step on this line"
                onClick={(e) => (e.stopPropagation(), calls.addOn(id, e.currentTarget))}
                className={cn(
                  "nodrag nopan flex size-[18px] items-center justify-center rounded-[5px] border border-ink/25 bg-elevation-5 text-ink-muted opacity-0 transition-opacity outline-none group-hover/line:opacity-100 hover:border-ion-deep hover:text-ion-deep focus-visible:opacity-100 pointer-coarse:opacity-100",
                  selected && "opacity-100",
                )}
              >
                <Plus aria-hidden className="size-3" />
              </button>
            ) : null}
          </span>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
});
