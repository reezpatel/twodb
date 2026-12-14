import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";
import { ZoomControls } from "../../layer/zoom-controls";
import { Dialog, DialogContent, DialogTitle } from "../dialog/dialog";
import { parseMermaid, type MermaidDiagram } from "./mermaid-parse";
import { layoutFlowchart, layoutSequence, textSize, type FlowchartLayout, type SeqLayout } from "./mermaid-layout";
import { MAX_ZOOM, MIN_ZOOM, SIZE_MAX_HEIGHT, ZOOM_STEP, clampZoom, fitZoom, overflows, scaledBox, zoomBy, type Size } from "./mermaid-zoom";

const mermaidVariants = cva("relative overflow-hidden rounded-[10px] border border-outline bg-paper", {
  variants: { tone: { paper: "", stone: "bg-stone/40" } },
  defaultVariants: { tone: "paper" },
});

const mermaidScrollVariants = cva("overflow-auto overscroll-contain", {
  variants: { size: { sm: "max-h-64", md: "max-h-96", lg: "max-h-[36rem]", full: "" } },
  defaultVariants: { size: "md" },
});

export interface MermaidProps extends VariantProps<typeof mermaidVariants>, VariantProps<typeof mermaidScrollVariants> {
  /** Mermaid source (fences are tolerated). */
  source: string;
  className?: string;
  /** Accessible name of the figure. */
  label?: string;
  /** Zoom controls + fullscreen. Off for a purely decorative diagram. */
  controls?: boolean;
}

/**
 * Mermaid diagram: flowchart/graph and sequenceDiagram render as SVG; anything
 * else falls back to the source text. The diagram sits in a viewport with zoom
 * controls (buttons, ctrl/⌘-wheel, +/−/0 keys), drag-to-pan and a fullscreen
 * dialog. A diagram larger than its frame auto-fits on first paint.
 */
export function Mermaid({ source, className, tone, size, label, controls = true }: MermaidProps) {
  const diagram = React.useMemo(() => parseMermaid(source), [source]);
  if (!diagram) return <MermaidSource source={source} className={className} />;
  return <MermaidFigure diagram={diagram} className={className} tone={tone} size={size} label={label} controls={controls} />;
}

function MermaidFigure({
  diagram,
  tone,
  size,
  label,
  className,
  controls,
}: { diagram: MermaidDiagram } & Omit<MermaidProps, "source">) {
  const chart = React.useMemo(() => (diagram.kind === "flowchart" ? layoutFlowchart(diagram) : null), [diagram]);
  const seq = React.useMemo(() => (diagram.kind === "sequence" ? layoutSequence(diagram) : null), [diagram]);
  const content: Size = chart
    ? { width: Math.max(chart.width, 1) + 8, height: Math.max(chart.height, 1) + 8 }
    : { width: Math.max(seq!.width, 1), height: Math.max(seq!.height, 1) };
  const art = chart ? <FlowchartSvg chart={chart} /> : <SequenceSvg layout={seq!} />;
  const caption = label ?? `${diagram.kind} diagram`;

  // Shared between the inline frame and the fullscreen one: zooming either keeps the other in step.
  const [zoom, setZoom] = React.useState(1);
  const [fullscreen, setFullscreen] = React.useState(false);

  return (
    <>
      <figure data-slot="mermaid" data-kind={diagram.kind} className={cn(mermaidVariants({ tone }), className)}>
        <MermaidViewport
          art={art}
          content={content}
          zoom={zoom}
          onZoom={setZoom}
          className={mermaidScrollVariants({ size })}
          maxHeight={SIZE_MAX_HEIGHT[size ?? "md"] ?? SIZE_MAX_HEIGHT.md}
          controls={controls}
          onToggleFullscreen={() => setFullscreen(true)}
          label={caption}
        />
        <figcaption className="sr-only">{caption}</figcaption>
      </figure>
      <Dialog open={fullscreen} onOpenChange={setFullscreen}>
        <DialogContent size="app" className="h-[96dvh] w-[98vw] max-w-none gap-0 overflow-hidden p-0">
          <div className="flex h-full min-h-0 flex-col">
            <DialogTitle className="flex shrink-0 items-center gap-2 border-b border-outline px-4 py-2.5 pr-12 text-[13px] font-medium">
              {caption}
            </DialogTitle>
            <MermaidViewport
              art={art}
              content={content}
              zoom={zoom}
              onZoom={setZoom}
              className="bg-paper"
              controls
              fullscreen
              onToggleFullscreen={() => setFullscreen(false)}
              label={caption}
            />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

const VIEW_PAD = 12;

interface MermaidViewportProps {
  art: React.ReactNode;
  /** Natural (unscaled) size of the drawing. */
  content: Size;
  zoom: number;
  onZoom: (zoom: number) => void;
  className?: string;
  /** Height the frame may use (px). Inline it comes from the size variant; fullscreen fills the dialog. */
  maxHeight?: number;
  controls?: boolean;
  fullscreen?: boolean;
  onToggleFullscreen?: () => void;
  label: string;
}

/** Scrollable, zoomable, pannable frame around the drawing. */
function MermaidViewport({ art, content, zoom, onZoom, className, maxHeight, controls, fullscreen, onToggleFullscreen, label }: MermaidViewportProps) {
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const autoFit = React.useRef(false);
  /** Where the viewport was looking before a zoom change: restored after the new size paints. */
  const pendingCenter = React.useRef<{ x: number; y: number } | null>(null);
  const drag = React.useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  /**
   * The frame's usable box. Height comes from the frame's own limit (the size
   * variant, or the dialog when fullscreen) — not from `clientHeight`, which
   * shrinks with the drawing and would ratchet the zoom down on every "fit".
   */
  const availableBox = (el: HTMLElement): Size => ({
    width: el.clientWidth,
    // Inline the frame is capped at the size variant's height; use the cap, not the (already scaled) content height.
    height: maxHeight && Number.isFinite(maxHeight) ? maxHeight : el.clientHeight,
  });

  // Fit once when the diagram is bigger than its frame, so the whole thing is visible without scrolling.
  React.useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      if (autoFit.current) return;
      autoFit.current = true;
      const box = availableBox(el);
      if (overflows(box, content)) onZoom(fitZoom(box, content, VIEW_PAD));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content.width, content.height]);

  // Keep the same part of the diagram in view while zooming.
  React.useLayoutEffect(() => {
    const el = scrollRef.current;
    const center = pendingCenter.current;
    if (!el || !center) return;
    pendingCenter.current = null;
    el.scrollLeft = center.x * el.scrollWidth - el.clientWidth / 2;
    el.scrollTop = center.y * el.scrollHeight - el.clientHeight / 2;
  }, [zoom]);

  const zoomTo = (next: number) => {
    const el = scrollRef.current;
    if (el) {
      pendingCenter.current = {
        x: (el.scrollLeft + el.clientWidth / 2) / Math.max(1, el.scrollWidth),
        y: (el.scrollTop + el.clientHeight / 2) / Math.max(1, el.scrollHeight),
      };
    }
    onZoom(clampZoom(next));
  };

  const fit = () => {
    const el = scrollRef.current;
    onZoom(el ? fitZoom(availableBox(el), content, VIEW_PAD) : 1);
  };

  // ctrl/⌘-wheel zooms (plain wheel scrolls, as in any scroll box).
  const onWheel = (e: React.WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    zoomTo(zoomBy(zoom, Math.exp(-e.deltaY * 0.002)));
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "+" || e.key === "=") zoomTo(zoomBy(zoom, ZOOM_STEP));
    else if (e.key === "-" || e.key === "_") zoomTo(zoomBy(zoom, 1 / ZOOM_STEP));
    else if (e.key === "0") zoomTo(1);
    else if (e.key === "f" && onToggleFullscreen) onToggleFullscreen();
    else return;
    e.preventDefault();
  };

  // Drag to pan (the box is scrollable, so this is just scrollLeft/scrollTop).
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !scrollRef.current) return;
    if ((e.target as HTMLElement).closest("button")) return;
    drag.current = { x: e.clientX, y: e.clientY, left: scrollRef.current.scrollLeft, top: scrollRef.current.scrollTop };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    const el = scrollRef.current;
    if (!d || !el) return;
    el.scrollLeft = d.left - (e.clientX - d.x);
    el.scrollTop = d.top - (e.clientY - d.y);
  };
  const endDrag = (e: React.PointerEvent) => {
    if (!drag.current) return;
    drag.current = null;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      /* pointer already released */
    }
  };

  const box = scaledBox(content, zoom);
  return (
    // Fullscreen fills the dialog; inline the wrapper hugs the drawing (up to the size's max height).
    <div className={cn("relative min-h-0", fullscreen && "flex min-h-0 flex-1 flex-col")}>
      <div
        ref={scrollRef}
        data-slot="mermaid-viewport"
        role="group"
        aria-label={`${label} — zoom ${Math.round(zoom * 100)}%`}
        tabIndex={0}
        onWheel={onWheel}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className={cn(
          "cursor-grab rounded-[10px] outline-none focus-visible:outline-2 focus-visible:outline-ion-deep active:cursor-grabbing",
          fullscreen && "min-h-0 flex-1",
          className,
        )}
      >
        {/* Sizing box: the scaled drawing's footprint, so scrollbars match what you see. */}
        <div style={{ width: box.width + VIEW_PAD * 2, height: box.height + VIEW_PAD * 2 }} className="relative">
          <div
            style={{
              position: "absolute",
              top: VIEW_PAD,
              left: VIEW_PAD,
              width: content.width,
              height: content.height,
              transform: `scale(${zoom})`,
              transformOrigin: "top left",
            }}
          >
            {art}
          </div>
        </div>
      </div>
      {controls ? (
        <div className={cn("absolute bottom-2 right-2 z-10", fullscreen ? "bottom-3 right-3" : "")}>
          <ZoomControls
            zoom={zoom}
            onZoomIn={() => zoomTo(zoomBy(zoom, ZOOM_STEP))}
            onZoomOut={() => zoomTo(zoomBy(zoom, 1 / ZOOM_STEP))}
            onFit={fit}
            onReset={() => zoomTo(1)}
            canZoomIn={zoom < MAX_ZOOM}
            canZoomOut={zoom > MIN_ZOOM}
            onToggleFullscreen={onToggleFullscreen}
            fullscreen={fullscreen}
          />
        </div>
      ) : null}
    </div>
  );
}

/** Fallback: the diagram type is not supported by the built-in renderer. */
function MermaidSource({ source, className }: { source: string; className?: string }) {
  return (
    <pre
      data-slot="mermaid-source"
      className={cn("overflow-auto rounded-[10px] border border-outline bg-stone/40 p-3 font-mono text-[12px] leading-5 text-ink/90", className)}
    >
      {source.trim()}
    </pre>
  );
}

const STROKE = "var(--ink-muted)";
const LINE = "var(--outline)";
const INK = "var(--ink)";
const SURFACE = "var(--surface-muted)";

const NODE_FILL: Record<string, string> = {
  process: SURFACE,
  rounded: SURFACE,
  stadium: SURFACE,
  subroutine: SURFACE,
  decision: "color-mix(in oklab, var(--glow) 45%, transparent)",
  database: "color-mix(in oklab, var(--ion) 40%, transparent)",
  circle: "color-mix(in oklab, var(--tritium) 45%, transparent)",
  hexagon: "color-mix(in oklab, var(--transmute) 40%, transparent)",
  note: "color-mix(in oklab, var(--materials) 45%, transparent)",
};

function FlowchartSvg({ chart }: { chart: FlowchartLayout }) {
  const w = Math.max(chart.width, 1);
  const h = Math.max(chart.height, 1);
  return (
    <svg
      viewBox={`0 0 ${w + 8} ${h + 8}`}
      width={w + 8}
      height={h + 8}
      role="img"
      aria-label={`Flowchart with ${chart.nodes.length} steps`}
      style={{ display: "block" }}
    >
      <defs>
        <marker id="mm-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill={STROKE} />
        </marker>
        <marker id="mm-cross" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7">
          <path d="M 1 1 L 9 9 M 9 1 L 1 9" stroke={STROKE} strokeWidth={1.6} />
        </marker>
        <marker id="mm-dot" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6">
          <circle cx="5" cy="5" r="4" fill={STROKE} />
        </marker>
      </defs>
      {chart.groups.map((g) => (
        <g key={g.id}>
          <rect x={g.x} y={g.y} width={g.width} height={g.height} rx={8} fill="none" stroke={LINE} strokeDasharray="4 4" />
          <text x={g.x + 10} y={g.y + 15} fontSize={11} fill={STROKE} fontFamily="inherit">
            {g.title}
          </text>
        </g>
      ))}
      {chart.edges.map((e, i) => (
        <g key={i}>
          <path
            d={e.path}
            fill="none"
            stroke={STROKE}
            strokeWidth={1.4}
            strokeDasharray={e.dashed ? "5 4" : undefined}
            markerEnd={e.plain ? undefined : e.head === "cross" ? "url(#mm-cross)" : e.head === "circle" ? "url(#mm-dot)" : "url(#mm-arrow)"}
            markerStart={e.both ? "url(#mm-arrow)" : undefined}
          />
          {e.label ? (
            <g>
              <rect
                x={e.labelX - textSize(e.label).width / 2 - 4}
                y={e.labelY - 8}
                width={textSize(e.label).width + 8}
                height={16}
                rx={4}
                fill="var(--paper)"
                stroke={LINE}
              />
              <text x={e.labelX} y={e.labelY + 4} fontSize={11} textAnchor="middle" fill={STROKE} fontFamily="inherit">
                {e.label}
              </text>
            </g>
          ) : null}
        </g>
      ))}
      {chart.nodes.map((p) => (
        <FlowNode key={p.node.id} placed={p} />
      ))}
    </svg>
  );
}

function FlowNode({ placed }: { placed: FlowchartLayout["nodes"][number] }) {
  const { x, y, width, height, node } = placed;
  const fill = NODE_FILL[node.shape] ?? SURFACE;
  const cx = x + width / 2;
  const cy = y + height / 2;
  const lines = textSize(node.label).lines;

  let shape: React.ReactNode;
  switch (node.shape) {
    case "decision":
      shape = <polygon points={`${cx},${y} ${x + width},${cy} ${cx},${y + height} ${x},${cy}`} fill={fill} stroke={STROKE} strokeWidth={1.4} />;
      break;
    case "database":
      shape = (
        <>
          <rect x={x} y={y + 6} width={width} height={height - 12} fill={fill} stroke={STROKE} strokeWidth={1.4} />
          <ellipse cx={cx} cy={y + 6} rx={width / 2} ry={6} fill={fill} stroke={STROKE} strokeWidth={1.4} />
          <ellipse cx={cx} cy={y + height - 6} rx={width / 2} ry={6} fill={fill} stroke={STROKE} strokeWidth={1.4} />
        </>
      );
      break;
    case "circle":
      shape = <ellipse cx={cx} cy={cy} rx={width / 2} ry={height / 2} fill={fill} stroke={STROKE} strokeWidth={1.4} />;
      break;
    case "hexagon":
      shape = (
        <polygon
          points={`${x + 12},${y} ${x + width - 12},${y} ${x + width},${cy} ${x + width - 12},${y + height} ${x + 12},${y + height} ${x},${cy}`}
          fill={fill}
          stroke={STROKE}
          strokeWidth={1.4}
        />
      );
      break;
    case "stadium":
      shape = <rect x={x} y={y} width={width} height={height} rx={height / 2} fill={fill} stroke={STROKE} strokeWidth={1.4} />;
      break;
    case "rounded":
    case "note":
      shape = <rect x={x} y={y} width={width} height={height} rx={10} fill={fill} stroke={STROKE} strokeWidth={1.4} />;
      break;
    case "subroutine":
      shape = (
        <>
          <rect x={x} y={y} width={width} height={height} rx={3} fill={fill} stroke={STROKE} strokeWidth={1.4} />
          <line x1={x + 8} y1={y} x2={x + 8} y2={y + height} stroke={STROKE} strokeWidth={1.4} />
          <line x1={x + width - 8} y1={y} x2={x + width - 8} y2={y + height} stroke={STROKE} strokeWidth={1.4} />
        </>
      );
      break;
    default:
      shape = <rect x={x} y={y} width={width} height={height} rx={4} fill={fill} stroke={STROKE} strokeWidth={1.4} />;
  }

  const firstLineY = cy - ((lines.length - 1) * 16) / 2 + 4;
  return (
    <g>
      {shape}
      {lines.map((line, i) => (
        <text key={i} x={cx} y={firstLineY + i * 16} fontSize={12} textAnchor="middle" fill={INK} fontFamily="inherit">
          {line}
        </text>
      ))}
    </g>
  );
}

const SEQ_HEAD_H = 32;

function SequenceSvg({ layout }: { layout: SeqLayout }) {
  const { participants, rows, width, height, lifelineBottom } = layout;
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      role="img"
      aria-label={`Sequence diagram with ${participants.length} participants`}
      style={{ display: "block" }}
    >
      <defs>
        <marker id="sq-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill={STROKE} />
        </marker>
        <marker id="sq-open" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10" fill="none" stroke={STROKE} strokeWidth={1.6} />
        </marker>
        <marker id="sq-cross" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7">
          <path d="M 1 1 L 9 9 M 9 1 L 1 9" stroke={STROKE} strokeWidth={1.6} />
        </marker>
      </defs>
      {participants.map((p) => {
        const cx = p.x + p.width / 2;
        return (
          <g key={p.id}>
            <line x1={cx} y1={SEQ_HEAD_H} x2={cx} y2={lifelineBottom} stroke={LINE} strokeDasharray="4 4" />
            <rect x={p.x} y={2} width={p.width} height={SEQ_HEAD_H - 4} rx={6} fill={SURFACE} stroke={STROKE} strokeWidth={1.4} />
            <text x={cx} y={SEQ_HEAD_H / 2 + 4} fontSize={12} textAnchor="middle" fill={INK} fontFamily="inherit">
              {p.label}
            </text>
          </g>
        );
      })}
      {rows.map((row, i) => {
        if (row.kind === "note") {
          const lines = textSize(row.text).lines;
          const noteH = lines.length * 16 + 10;
          return (
            <g key={i}>
              <rect x={row.x} y={row.y - 10} width={row.width} height={noteH} rx={4} fill={NODE_FILL.note} stroke={STROKE} strokeWidth={1} />
              {lines.map((line, li) => (
                <text key={li} x={row.x + 8} y={row.y + 6 + li * 16} fontSize={11} fill={INK} fontFamily="inherit">
                  {line}
                </text>
              ))}
            </g>
          );
        }
        if (row.self) {
          // Self-call: a small loop out to the right and back.
          const x = row.fromX;
          const y = row.y - 8;
          return (
            <g key={i}>
              <path
                d={`M ${x} ${y} h 26 v 18 h -26`}
                fill="none"
                stroke={STROKE}
                strokeWidth={1.4}
                strokeDasharray={row.dashed ? "5 4" : undefined}
                markerEnd="url(#sq-arrow)"
              />
              <text x={x + 34} y={y + 12} fontSize={11} fill={INK} fontFamily="inherit">
                {row.text}
              </text>
            </g>
          );
        }
        const midX = (row.fromX + row.toX) / 2;
        return (
          <g key={i}>
            <line
              x1={row.fromX}
              y1={row.y - 8}
              x2={row.toX}
              y2={row.y - 8}
              stroke={STROKE}
              strokeWidth={1.4}
              strokeDasharray={row.dashed ? "5 4" : undefined}
              markerEnd={row.head === "cross" ? "url(#sq-cross)" : row.head === "open" || row.head === "async" ? "url(#sq-open)" : "url(#sq-arrow)"}
            />
            <text
              x={midX}
              y={row.y - 14}
              fontSize={11}
              textAnchor="middle"
              fill={INK}
              fontFamily="inherit"
              // Halo behind the text so a label wider than the arrow gap stays readable.
              style={{ paintOrder: "stroke", stroke: "var(--paper)", strokeWidth: 3 }}
            >
              {row.text}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

