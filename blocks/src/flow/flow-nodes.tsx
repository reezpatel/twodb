import * as React from "react";
import { Handle, NodeResizer, Position, type Node, type NodeProps } from "@xyflow/react";
import { Plus } from "lucide-react";
import { Textarea } from "../textarea";
import { cn } from "../utils";
import { cardHeight, HEAD, waysOf, wayY, type FlowNoteNode, type FlowStepNode } from "./layout";
import { StepCard } from "./step-card";
import type { StepWay } from "./types";

export type NoteChange = Partial<Pick<FlowNoteNode, "text" | "x" | "y" | "width" | "height">>;
/** What the parts of the canvas call. It never changes, so that nothing is drawn again for it. */
export interface CanvasCalls {
  addAt: (from: string, way: string | null, button: HTMLElement) => void;
  addOn: (line: string, button: HTMLElement) => void;
  sizing: (id: string, box: { x: number; y: number; width: number; height: number }, done: boolean) => void;
  note: (id: string, change: NoteChange) => void;
  edit: (id: string | undefined) => void;
}
export const Calls = React.createContext<CanvasCalls | null>(null);

export type StepNode = Node<{ node: FlowStepNode; edit: boolean; /** The ways that have no line yet, as JSON */ free: string; target: boolean }, "step" | "loop">;
export type NoteNode = Node<{ node: FlowNoteNode; edit: boolean; writing: boolean }, "note">;

export const LOST = "lost";
export const handleOf = (way: string | null | undefined) => (way == null ? "out" : `way ${way}`);
export const wayOf = (handle: string | null | undefined) => (handle?.startsWith("way ") ? handle.slice(4) : null);
/** Where lines begin and end, so that the canvas does not have to measure it. */
export function handlesOf(n: FlowStepNode, width: number): NonNullable<Node["handles"]> {
  const ways = waysOf(n.card.ways);
  const out = (id: string, y: number) => ({ id, type: "source" as const, position: Position.Right, x: width, y, width: 1, height: 1 });
  return [
    ...ways.map((w, i) => out(handleOf(w.id), wayY(ways, i))),
    out(LOST, HEAD / 2),
    ...(n.kind === "trigger" ? [] : [{ id: "in", type: "target" as const, position: Position.Left, x: 0, y: HEAD / 2, width: 1, height: 1 }]),
  ];
}

// Lines go to the edge of a handle, so it is tiny. Around it are what is seen, and a larger place to press.
const spot = "!size-0.5 !min-h-0 !min-w-0 !rounded-none !border-0 !bg-transparent before:absolute before:-inset-[9px] after:absolute after:bg-ink-muted after:transition-colors";

function Ways({ id, edit, free, children }: { id: string; edit: boolean; free: string; children: (atWay: (way: string | null) => React.ReactNode, atStart: React.ReactNode) => React.ReactNode }) {
  const calls = React.useContext(Calls)!;
  const open = JSON.parse(free) as (string | null)[];
  return children(
    (way) => (
      <>
        <Handle id={handleOf(way)} type="source" position={Position.Right} isConnectable={edit} className={cn(spot, "after:-inset-1 after:rounded-full after:border-2 after:border-[var(--flow-node,var(--elevation-5))]", edit && "hover:after:bg-ion-deep")} />
        {open.includes(way) ? (
          <>
            <span aria-hidden className="pointer-events-none absolute top-1/2 left-full h-px w-3 bg-ink/30" />
            <button
              type="button"
              aria-label={way === null ? "Add a step after this" : `Add a step for "${way}"`}
              title={way === null ? "Add a step after this" : `Add a step for "${way}"`}
              onClick={(e) => (e.stopPropagation(), calls.addAt(id, way, e.currentTarget))}
              onDoubleClick={(e) => e.stopPropagation()}
              className="nodrag nopan absolute top-1/2 left-[calc(100%+10px)] flex size-[18px] -translate-y-1/2 items-center justify-center rounded-[5px] border border-ink/25 bg-elevation-5 typ-hint outline-none hover:border-ion-deep hover:typ-info focus-visible:outline-2 focus-visible:outline-ion-deep"
            >
              <Plus aria-hidden className="size-3" />
            </button>
          </>
        ) : null}
      </>
    ),
    <Handle id="in" type="target" position={Position.Left} isConnectable={edit} className={cn(spot, "after:-inset-x-0.5 after:-inset-y-1.5 after:rounded-[2px]", edit && "hover:after:bg-ion-deep")} style={{ top: HEAD / 2 }} />,
  );
}
/** For lines of a way that the step does not have any more. */
const lost = <Handle id={LOST} type="source" position={Position.Right} isConnectable={false} className="!pointer-events-none opacity-0" style={{ top: HEAD / 2 }} />;

export const StepOnCanvas = React.memo(function StepOnCanvas({ id, data, selected }: NodeProps<StepNode>) {
  return (
    <Ways id={id} edit={data.edit} free={data.free}>
      {(atWay, atStart) => (
        <>
          <StepCard {...data.node.card} selected={selected} atWay={atWay} atStart={data.node.kind === "trigger" ? null : atStart} />
          {lost}
        </>
      )}
    </Ways>
  );
});

const EDGES = { none: "border-ink/25", ready: "border-ink/25", running: "border-ion-deep", waiting: "border-warning", done: "border-success", failed: "border-destructive", skipped: "border-dashed border-ink/25", stopped: "border-ink/40" };
export const LoopOnCanvas = React.memo(function LoopOnCanvas({ id, data, selected }: NodeProps<StepNode>) {
  const { card } = data.node;
  const height = cardHeight(waysOf(card.ways as readonly StepWay[] | undefined));
  return (
    <Ways id={id} edit={data.edit} free={data.free}>
      {(atWay, atStart) => (
        <div data-slot="loop-frame" className={cn("pointer-events-none size-full rounded-[12px] border bg-ink/[0.035]", EDGES[card.state ?? "none"], selected && "ring-2 ring-ion-deep", data.target && "bg-ion-deep/10 ring-2 ring-ion-deep")}>
          <div className="flow-drag pointer-events-auto rounded-t-[11px] border-b border-ink/10 bg-[var(--flow-node,var(--elevation-5))]" style={{ height }}>
            <StepCard {...card} look="head" atWay={atWay} atStart={atStart} />
          </div>
          {lost}
        </div>
      )}
    </Ways>
  );
});

export const NoteOnCanvas = React.memo(function NoteOnCanvas({ id, data, selected }: NodeProps<NoteNode>) {
  const calls = React.useContext(Calls)!;
  const { text } = data.node;
  const given = React.useRef(false);
  const end = (next: string) => {
    if (given.current) return;
    given.current = true;
    if (next !== text) calls.note(id, { text: next });
    calls.edit(undefined);
  };
  React.useEffect(() => {
    if (data.writing) given.current = false;
  }, [data.writing]);
  return (
    <div data-slot="flow-note" className={cn("typ-body size-full rounded-[8px] border border-glow bg-glow/25 leading-5 ", selected && "ring-2 ring-ion-deep")}>
      {data.edit ? (
        <NodeResizer
          isVisible={selected}
          minWidth={120}
          minHeight={60}
          lineClassName="!border-transparent"
          handleClassName="!size-2.5 !rounded-[3px] !border-elevation-5 !bg-ion-deep"
          onResize={(_, p) => calls.sizing(id, p, false)}
          onResizeEnd={(_, p) => calls.sizing(id, p, true)}
        />
      ) : null}
      {data.writing ? (
        <div className="nodrag nopan nowheel size-full p-2.5" onKeyDown={(e) => e.stopPropagation()}>
          <Textarea
            aria-label="Note"
            appearance="bare"
            density="compact"
            resize="none"
            autoFocus
            defaultValue={text}
            className="size-full px-0 py-0"
            onFocus={(e) => e.currentTarget.setSelectionRange(text.length, text.length)}
            onBlur={(e) => end(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key !== "Escape" && !(e.key === "Enter" && (e.ctrlKey || e.metaKey))) return;
              e.preventDefault();
              const around = e.currentTarget.closest<HTMLElement>(".react-flow__node");
              end(e.currentTarget.value);
              around?.focus();
            }}
          />
        </div>
      ) : (
        <div className={cn("size-full overflow-y-auto p-2.5 whitespace-pre-wrap [overflow-wrap:anywhere]", selected && "nowheel")}>{text || <span className="typ-hint">Empty note</span>}</div>
      )}
    </div>
  );
});
