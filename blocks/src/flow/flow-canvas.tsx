import * as React from "react";
import { Background, BackgroundVariant, MiniMap, Panel, ReactFlow, ReactFlowProvider, SelectionMode, useReactFlow, useStore, type EdgeChange, type NodeChange } from "@xyflow/react";
import { Maximize, Minus, Plus } from "lucide-react";
import { IconButton } from "../icon-button";
import { Calls, handleOf, handlesOf, LoopOnCanvas, LOST, NoteOnCanvas, StepOnCanvas, wayOf, type CanvasCalls, type NoteChange, type NoteNode, type StepNode } from "./flow-nodes";
import { LineOnCanvas, type LineEdge } from "./flow-line";
import { boxesOf, canConnect, CARD_WIDTH, depthOf, flowInside, flowLineId, flowOrder, freePlace, GAP, GRID, HEAD, loopAt, moveBy, roomOn, snap, waysOf, type Box, type FlowLine, type FlowMove, type FlowNode } from "./layout";
import { sameNode } from "./same";
import { stepCardLabel } from "./step-card";

export type { NoteChange } from "./flow-nodes";
/** Where a new step goes. */
export interface FlowPlace {
  x: number;
  y: number;
  inside?: string;
}
export interface FlowAdd extends FlowPlace {
  from: string;
  way: string | null;
  /** The line that it goes on: that one is replaced by two. */
  line?: FlowLine;
  /** What has to move so that there is room. */
  moves: FlowMove[];
  /** The `+` in the window, to open a list there. */
  anchor: { left: number; top: number; width: number; height: number };
}
export interface FlowCanvasHandle {
  fit: () => void;
  /** Brings it into the middle. */
  show: (id: string) => void;
  /** The same, and it gets the keyboard. */
  focus: (id: string) => void;
  /** Starts to write in a note. */
  editNote: (id: string) => void;
  /** A free place in the middle of what is seen. */
  middle: () => FlowPlace;
}
export interface FlowCanvasProps {
  label: string;
  nodes: readonly FlowNode[];
  lines: readonly FlowLine[];
  /** Ids of nodes, and of lines (`flowLineId`). */
  selected?: readonly string[];
  onSelect?: (ids: string[]) => void;
  /** It can be looked at and selected, but not changed. */
  readOnly?: boolean;
  /** The color of the steps: `raised` stands out from the ground, `flat` is close to it, as cards are. */
  surface?: "raised" | "flat";
  /** Once at the end of dragging, or for each press of an arrow. What is in a loop is listed too. Set the new places at once. */
  onMove?: (moves: FlowMove[]) => void;
  /** Already checked: no circles, not into loops or out of them. */
  onConnect?: (line: { from: string; way: string | null; to: string }) => void;
  /** With all that is in deleted loops, and all lines of what is deleted. */
  onDelete?: (what: { nodes: string[]; lines: FlowLine[] }) => void;
  /** A `+` was pressed, or a new line was let go over the ground. */
  onAdd?: (at: FlowAdd) => void;
  /** Something of this type (of `dataTransfer`) can be dropped. */
  dropType?: string;
  onDropNew?: (data: string, at: FlowPlace) => void;
  onNote?: (id: string, change: NoteChange) => void;
  /** Enter or a double click on a step. */
  onOpen?: (id: string) => void;
  /** The small map. It is not shown where there is no room. */
  map?: boolean;
  ref?: React.Ref<FlowCanvasHandle>;
}

const nodeTypes = { step: StepOnCanvas, loop: LoopOnCanvas, note: NoteOnCanvas };
const edgeTypes = { line: LineOnCanvas };
type AnyNode = StepNode | NoteNode;
const STATE_COLORS = { none: "var(--ink-muted)", ready: "var(--ink-muted)", running: "var(--ion-deep)", waiting: "var(--warning)", done: "var(--success)", failed: "var(--destructive)", skipped: "var(--stone-hatch)", stopped: "var(--ink-muted)" };
const mapColor = (n: AnyNode) => (n.type === "note" ? "var(--glow)" : n.type === "loop" ? "color-mix(in oklab, var(--ink) 12%, transparent)" : STATE_COLORS[(n as StepNode).data.node.card.state ?? "none"]);
const LOOK = {
  "--xy-attribution-background-color": "transparent",
  "--xy-minimap-background-color": "var(--elevation-3)",
  "--xy-minimap-mask-background-color": "color-mix(in oklab, var(--ink) 8%, transparent)",
  "--xy-connectionline-stroke": "var(--ion-deep)",
  "--xy-connectionline-stroke-width": 2,
  "--xy-selection-background-color": "color-mix(in oklab, var(--ion-deep) 10%, transparent)",
  "--xy-selection-border": "1px solid var(--ion-deep)",
} as React.CSSProperties;
const FLAT = { ...LOOK, "--flow-node": "var(--elevation-3)" } as React.CSSProperties;
const HELP = "Enter opens it. The arrow keys move it, with Shift farther. Plus adds a step after it. Delete deletes it.";
const NO: readonly string[] = [];

/** A workflow: steps with lines between them. It keeps nothing itself, except what is dragged right now. */
export function FlowCanvas(props: FlowCanvasProps) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}

function Canvas(props: FlowCanvasProps) {
  const { label, nodes, lines, selected = NO, readOnly = false, surface = "raised", dropType, map = true, onOpen, onAdd, onDropNew, onNote, ref } = props;
  const root = React.useRef<HTMLDivElement>(null);
  const flow = useReactFlow<AnyNode, LineEdge>();
  const [drag, setDrag] = React.useState<ReadonlyMap<string, { x: number; y: number }>>();
  const [size, setSize] = React.useState<Box & { id: string }>();
  const [writing, setWriting] = React.useState<string>();
  const [said, setSaid] = React.useState("");

  const still = React.useMemo(() => boxesOf(nodes), [nodes]);
  const dragged = React.useMemo(() => place(nodes, lines, still, drag), [nodes, lines, still, drag]);
  const boxes = React.useMemo(() => (dragged === undefined ? still : boxesOf(dragged.nodes)), [dragged, still]);
  const now = React.useRef({ ...props, selected, still, drag, dragged, picked: new Set(selected) });
  now.current = { ...props, selected, still, drag, dragged, picked: now.current.picked };
  React.useLayoutEffect(() => {
    now.current.picked = new Set(selected);
  });

  const ordered = React.useMemo(() => flowOrder(nodes, lines), [nodes, lines]);
  // Nodes that have not changed stay the same objects. So 200 steps are smooth while one is dragged.
  const nodeCache = React.useRef(new Map<string, AnyNode>());
  const rfNodes = React.useMemo(() => {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const moved = dragged && new Map(dragged.nodes.map((n) => [n.id, n]));
    const picked = new Set(selected);
    const used = new Set(lines.map((l) => JSON.stringify([l.from, l.way ?? null])));
    const cache = new Map<string, AnyNode>();
    const all = ordered.map((n) => {
      const b = size?.id === n.id ? size : boxes.get(n.id)!;
      const before = nodeCache.current.get(n.id);
      const base = { id: n.id, position: { x: b.x, y: b.y }, width: b.width, height: b.height, measured: { width: b.width, height: b.height }, selected: picked.has(n.id), draggable: !readOnly && !(writing === n.id) };
      let next: AnyNode;
      if (n.kind === "note") {
        const node = before?.type === "note" && sameNode(before.data.node, n) ? before.data.node : n;
        next = { ...base, type: "note", zIndex: 0, ariaLabel: `Note: ${n.text || "empty"}`, data: { node, edit: !readOnly && !!onNote, writing: writing === n.id } };
      } else {
        const node = before && before.type !== "note" && sameNode(before.data.node, n) ? before.data.node : n;
        const free = readOnly || !onAdd ? [] : waysOf(n.card.ways).map((w) => w.id).filter((w) => !used.has(JSON.stringify([n.id, w])));
        next = {
          ...base,
          type: n.kind === "loop" ? "loop" : "step",
          zIndex: 2 + 2 * depthOf(moved ?? byId, n.id),
          ariaLabel: stepCardLabel(n.card),
          handles: handlesOf(n, b.width),
          data: { node, edit: !readOnly, free: JSON.stringify(free), target: dragged?.into === n.id },
          ...(n.kind === "loop" ? { dragHandle: ".flow-drag", style: { pointerEvents: "none" } } : {}),
        };
      }
      const same = before && before.data.node === next.data.node && JSON.stringify({ ...before, data: { ...before.data, node: 0 } }) === JSON.stringify({ ...next, data: { ...next.data, node: 0 } });
      cache.set(n.id, same ? before : next);
      return cache.get(n.id)!;
    });
    nodeCache.current = cache;
    return all;
  }, [ordered, nodes, lines, boxes, dragged, size, selected, readOnly, writing, onNote, onAdd]);

  const lineCache = React.useRef(new Map<string, LineEdge>());
  const rfLines = React.useMemo(() => {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const picked = new Set(selected);
    const cache = new Map<string, LineEdge>();
    for (const l of lines) {
      const [from, id] = [byId.get(l.from), flowLineId(l)];
      if (!from || from.kind === "note" || !byId.has(l.to) || cache.has(id)) continue;
      const way = waysOf(from.card.ways).find((w) => w.id === (l.way ?? null));
      const z = 1 + 2 * depthOf(byId, l.from);
      const next: LineEdge = {
        id, type: "line", source: l.from, sourceHandle: way ? handleOf(l.way) : LOST, target: l.to, targetHandle: "in", zIndex: z, selected: picked.has(id),
        focusable: true, domAttributes: { tabIndex: -1 }, ariaLabel: `Line to ${(byId.get(l.to) as { card?: { title: string } }).card?.title ?? ""}`,
        data: { line: l, label: l.label ?? way?.label ?? l.way ?? "", add: !readOnly && !!onAdd, lost: !way, z },
      };
      const before = lineCache.current.get(id);
      cache.set(id, before && JSON.stringify(before) === JSON.stringify(next) ? before : next);
    }
    lineCache.current = cache;
    return [...cache.values()];
  }, [nodes, lines, selected, readOnly, onAdd]);

  const pick = (changes: readonly { type: string; id?: string; selected?: boolean }[]) => {
    const { picked, onSelect } = now.current;
    const size = [...picked].join("\n");
    for (const c of changes) if (c.type === "select") c.selected ? picked.add(c.id!) : picked.delete(c.id!);
    if ([...picked].join("\n") !== size) onSelect?.([...picked]);
  };
  const onNodesChange = React.useCallback((changes: NodeChange<AnyNode>[]) => {
    pick(changes);
    const places = changes.flatMap((c) => (c.type === "position" && c.position && c.dragging ? [{ id: c.id, at: c.position }] : []));
    if (!places.length) return;
    const next = new Map(places.flatMap(({ id, at }) => {
      const b = now.current.still.get(id);
      return b ? [[id, { x: snap(at.x - b.x), y: snap(at.y - b.y) }] as const] : [];
    }));
    const old = now.current.drag;
    if (old && old.size === next.size && [...next].every(([id, d]) => old.get(id)?.x === d.x && old.get(id)?.y === d.y)) return;
    setDrag(next);
  }, []);
  const onEdgesChange = React.useCallback((changes: EdgeChange<LineEdge>[]) => pick(changes), []);
  const dropped = React.useCallback(() => {
    const { dragged, onMove } = now.current;
    setDrag(undefined);
    if (dragged?.moves.length) onMove?.(dragged.moves);
  }, []);

  const calls = React.useMemo<CanvasCalls>(() => {
    const rect = (e: HTMLElement) => {
      const { left, top, width, height } = e.getBoundingClientRect();
      return { left, top, width, height };
    };
    return {
      addAt: (from, way, button) => {
        const { nodes, still, onAdd } = now.current;
        const n = nodes.find((x) => x.id === from);
        const b = still.get(from);
        if (!n || n.kind === "note" || !b) return;
        onAdd?.({ from, way, inside: n.inside, ...freePlace(nodes, still, b.x + b.width + GAP, b.y, n.inside), moves: [], anchor: rect(button) });
      },
      addOn: (id, button) => {
        const { nodes, lines, still, onAdd } = now.current;
        const line = lines.find((l) => flowLineId(l) === id);
        const from = nodes.find((n) => n.id === line?.from);
        if (!line || !from || from.kind === "note") return;
        const { x, y, moves } = roomOn(nodes, lines, still, line);
        onAdd?.({ from: line.from, way: line.way ?? null, line, inside: from.inside, x, y, moves, anchor: rect(button) });
      },
      sizing: (id, { x, y, width, height }, done) => {
        const box = { x: snap(x), y: snap(y), width: snap(width), height: snap(height) };
        setSize(done ? undefined : { id, ...box });
        if (done) now.current.onNote?.(id, box);
      },
      note: (id, change) => now.current.onNote?.(id, change),
      edit: setWriting,
    };
  }, []);

  const show = React.useCallback((id: string) => {
    const b = now.current.still.get(id);
    if (!b) return;
    const loop = b.width > 600 || b.height > 400;
    if (loop) void flow.fitBounds(b, { padding: 0.15 });
    else void flow.setCenter(b.x + b.width / 2, b.y + b.height / 2, { zoom: Math.max(flow.getZoom(), 0.8) });
  }, [flow]);
  const fit = React.useCallback(() => void flow.fitView({ padding: 0.12, maxZoom: 1 }), [flow]);
  const nodeAt = (id: string) => root.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
  React.useImperativeHandle(ref, () => ({
    fit,
    show,
    focus: (id) => (show(id), nodeAt(id)?.focus({ preventScroll: true })),
    editNote: setWriting,
    middle: () => {
      const r = root.current!.getBoundingClientRect();
      const p = flow.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
      return freePlace(now.current.nodes, now.current.still, p.x - CARD_WIDTH / 2, p.y - HEAD / 2);
    },
  }), [fit, show, flow]);

  const placeAt = (x: number, y: number): FlowPlace => {
    const p = flow.screenToFlowPosition({ x, y });
    const inside = loopAt(nodes, still, p.x, p.y);
    return { inside, x: snap(p.x - CARD_WIDTH / 2), y: snap(p.y - HEAD / 2) };
  };
  const remove = () => {
    const picked = new Set(selected);
    const gone = new Set(nodes.filter((n) => picked.has(n.id)).flatMap((n) => [n.id, ...(n.kind === "loop" ? flowInside(nodes, n.id) : [])]));
    const lost = lines.filter((l) => picked.has(flowLineId(l)) || gone.has(l.from) || gone.has(l.to));
    if (!gone.size && !lost.length) return;
    props.onDelete?.({ nodes: [...gone], lines: lost });
    root.current?.focus();
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (e.defaultPrevented || e.altKey || e.nativeEvent.isComposing || t.closest("input, textarea, [contenteditable=true]")) return;
    const id = t.classList.contains("react-flow__node") ? t.dataset["id"] : undefined;
    const n = nodes.find((x) => x.id === id);
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if ((e.key === "Delete" || e.key === "Backspace") && !readOnly && !t.closest("button")) {
      // What has the keyboard counts, also if it was never selected.
      if (n && !selected.includes(n.id)) {
        const inner = n.kind === "loop" ? flowInside(nodes, n.id) : [];
        const gone = new Set([n.id, ...inner]);
        props.onDelete?.({ nodes: [...gone], lines: lines.filter((l) => gone.has(l.from) || gone.has(l.to)) });
        root.current?.focus();
      } else remove();
    } else if (!n || e.ctrlKey || e.metaKey) return;
    else if (e.key === "Enter") {
      if (!selected.includes(n.id)) props.onSelect?.([n.id]);
      if (n.kind !== "note") onOpen?.(n.id);
      else if (!readOnly && onNote) setWriting(n.id);
    } else if (arrow) {
      if (readOnly) return;
      const far = GRID * (e.shiftKey ? 5 : 1);
      const which = selected.includes(n.id) ? selected.filter((s) => still.has(s)) : [n.id];
      const moves = moveBy(nodes, new Map(which.map((w) => [w, { x: arrow[0]! * far, y: arrow[1]! * far }])));
      props.onMove?.(moves);
      const m = moves.find((x) => x.id === n.id);
      if (m) setSaid(`Moved to ${m.x}, ${m.y}`);
    } else if (e.key === "+" && !readOnly && onAdd && n.kind !== "note") {
      const free = waysOf(n.card.ways).find((w) => !lines.some((l) => l.from === n.id && (l.way ?? null) === w.id));
      const line = lines.find((l) => l.from === n.id);
      if (free) calls.addAt(n.id, free.id, t);
      else if (line) calls.addOn(flowLineId(line), t);
      else return;
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      ref={root}
      role="region"
      aria-label={label}
      tabIndex={-1}
      data-slot="flow-canvas"
      className="@container relative min-h-0 min-w-0 flex-1 overflow-hidden bg-paper outline-none"
      style={surface === "flat" ? FLAT : LOOK}
      onKeyDownCapture={onKeyDown}
      onDragOver={(e) => {
        if (readOnly || !dropType || !onDropNew || !e.dataTransfer.types.includes(dropType)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDrop={(e) => {
        if (readOnly || !dropType || !onDropNew || !e.dataTransfer.types.includes(dropType)) return;
        e.preventDefault();
        onDropNew(e.dataTransfer.getData(dropType), placeAt(e.clientX, e.clientY));
      }}
    >
      <Calls.Provider value={calls}>
        <ReactFlow<AnyNode, LineEdge>
          nodes={rfNodes}
          edges={rfLines}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeDragStop={dropped}
          onSelectionDragStop={dropped}
          onNodeDoubleClick={(_, n) => (n.type === "note" ? !readOnly && onNote && setWriting(n.id) : onOpen?.(n.id))}
          onConnect={(c) => props.onConnect?.({ from: c.source, way: wayOf(c.sourceHandle), to: c.target })}
          isValidConnection={(c) => canConnect(nodes, lines, { from: c.source, way: wayOf(c.sourceHandle), to: c.target })}
          onConnectEnd={(e, c) => {
            if (!onAdd || c.toNode || c.fromHandle?.type !== "source" || !c.fromNode) return;
            const p = "changedTouches" in e ? e.changedTouches[0]! : e;
            const from = nodes.find((n) => n.id === c.fromNode!.id);
            if (!from || from.kind === "note") return;
            onAdd({ ...placeAt(p.clientX + 1, p.clientY), inside: from.inside, from: from.id, way: wayOf(c.fromHandle.id), moves: [], anchor: { left: p.clientX, top: p.clientY, width: 0, height: 0 } });
          }}
          nodesDraggable={!readOnly}
          nodesConnectable={!readOnly}
          connectOnClick={false}
          deleteKeyCode={null}
          multiSelectionKeyCode={["Meta", "Control", "Shift"]}
          selectionMode={SelectionMode.Partial}
          disableKeyboardA11y={false}
          zIndexMode="manual"
          minZoom={0.1}
          maxZoom={2}
          panOnScroll
          zoomOnDoubleClick={false}
          nodeDragThreshold={3}
          connectionRadius={30}
          fitView
          fitViewOptions={{ padding: 0.12, maxZoom: 1 }}
          attributionPosition="top-right"
          ariaLabelConfig={{ "node.a11yDescription.default": readOnly ? "Enter opens it." : HELP, "node.a11yDescription.keyboardDisabled": HELP, "edge.a11yDescription.default": "Delete deletes it." }}
        >
          <Background variant={BackgroundVariant.Dots} gap={2 * GRID} size={1.5} color="color-mix(in oklab, var(--ink) 18%, transparent)" />
          <Panel position="bottom-left">
            <Zoom onFit={fit} />
          </Panel>
          {map ? <MiniMap<AnyNode> pannable zoomable ariaLabel="Small map" nodeColor={mapColor} nodeBorderRadius={12} className="overflow-hidden rounded-[8px] border border-outline shadow-sm @max-2xl:hidden" style={{ width: 168, height: 112 }} /> : null}
        </ReactFlow>
      </Calls.Provider>
      <span role="status" className="sr-only">
        {said}
      </span>
    </div>
  );
}

function Zoom({ onFit }: { onFit: () => void }) {
  const flow = useReactFlow();
  const [least, most] = [useStore((s) => s.transform[2] <= s.minZoom), useStore((s) => s.transform[2] >= s.maxZoom)];
  return (
    <div role="group" aria-label="Zoom" className="flex gap-1">
      <IconButton variant="outline" label="Zoom out" disabled={least} onClick={() => void flow.zoomOut()}><Minus /></IconButton>
      <IconButton variant="outline" label="Zoom in" disabled={most} onClick={() => void flow.zoomIn()}><Plus /></IconButton>
      <IconButton variant="outline" label="Show everything" onClick={onFit}><Maximize /></IconButton>
    </div>
  );
}

/** Everything as it is while something is dragged. Steps without lines can be dragged into a loop and out of it. */
function place(nodes: readonly FlowNode[], lines: readonly FlowLine[], still: ReadonlyMap<string, Box>, drag: ReadonlyMap<string, { x: number; y: number }> | undefined) {
  if (!drag) return undefined;
  const moves = new Map(moveBy(nodes, drag).map((m) => [m.id, m]));
  const tied = new Set(lines.flatMap((l) => [l.from, l.to]));
  const free = new Set(nodes.filter((n) => n.kind !== "note" && n.kind !== "trigger" && drag.has(n.id) && moves.has(n.id) && !tied.has(n.id) && !(n.inside && moves.has(n.inside))).map((n) => n.id));
  const at = nodes.map((n): FlowNode => ({ ...n, ...pickPlace(moves.get(n.id)), ...(free.has(n.id) ? { inside: undefined } : {}) }));
  const boxes = boxesOf(at);
  const own = new Set([...drag.keys(), ...[...drag.keys()].flatMap((id) => flowInside(nodes, id))]);
  let into: string | undefined;
  for (const n of nodes) {
    if (!free.has(n.id) || n.kind === "note") continue;
    const b = boxes.get(n.id) ?? still.get(n.id)!;
    const loop = loopAt(at, boxes, b.x + CARD_WIDTH / 2, b.y + HEAD / 2, own);
    into ??= loop;
    if (loop !== n.inside) moves.set(n.id, { ...moves.get(n.id)!, inside: loop ?? null });
  }
  return { nodes: at, into, moves: [...moves.values()] };
}
const pickPlace = (m: FlowMove | undefined) => (m ? { x: m.x, y: m.y } : {});
