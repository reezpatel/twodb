import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";
import { parseMermaid } from "./mermaid-parse";
import { layoutFlowchart, layoutSequence, textSize, type FlowchartLayout, type SeqLayout } from "./mermaid-layout";

const mermaidVariants = cva("relative overflow-auto rounded-[10px] border border-outline bg-paper", {
  variants: {
    tone: { paper: "", stone: "bg-stone/40" },
    size: { sm: "max-h-64", md: "max-h-96", lg: "max-h-[36rem]", full: "" },
  },
  defaultVariants: { tone: "paper", size: "md" },
});

export interface MermaidProps extends VariantProps<typeof mermaidVariants> {
  /** Mermaid source (fences are tolerated). */
  source: string;
  className?: string;
  /** Accessible name of the figure. */
  label?: string;
}

/** Mermaid diagram: flowchart/graph and sequenceDiagram render as SVG; anything else falls back to the source text. */
export function Mermaid({ source, className, tone, size, label }: MermaidProps) {
  const diagram = React.useMemo(() => parseMermaid(source), [source]);
  if (!diagram) return <MermaidSource source={source} className={className} />;
  return (
    <figure data-slot="mermaid" data-kind={diagram.kind} className={cn(mermaidVariants({ tone, size }), className)}>
      <div className="min-w-fit p-3">
        {diagram.kind === "flowchart" ? <FlowchartSvg chart={layoutFlowchart(diagram)} /> : <SequenceSvg layout={layoutSequence(diagram)} />}
      </div>
      <figcaption className="sr-only">{label ?? `${diagram.kind} diagram`}</figcaption>
    </figure>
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
      style={{ maxWidth: "100%", height: "auto", display: "block" }}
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
          <rect
            x={g.x}
            y={g.y}
            width={g.width}
            height={g.height}
            rx={8}
            fill="none"
            stroke={LINE}
            strokeDasharray="4 4"
          />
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
      style={{ maxWidth: "100%", height: "auto", display: "block" }}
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
