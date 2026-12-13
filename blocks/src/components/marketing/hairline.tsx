import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

/**
 * Hairline — flat line illustrations for the marketing site.
 * One stroke weight, `outline`-ish ink, zone colours only as flat fills.
 * Each `figure` is a small isometric or schematic drawing.
 */
const hairlineVariants = cva("block h-auto w-full", {
  variants: {
    stroke: { ink: "text-ink", muted: "text-ink-muted", inverse: "text-paper" },
  },
  defaultVariants: { stroke: "ink" },
});

export type HairlineFigure = "rooms" | "stack" | "loop" | "container" | "agent" | "ports" | "shield" | "grid" | "brain" | "layers";

export interface HairlineProps extends Omit<React.ComponentProps<"svg">, "stroke">, VariantProps<typeof hairlineVariants> {
  figure: HairlineFigure;
  /** Accessible description; omit for decorative use. */
  title?: string;
}

const S = { fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinejoin: "round", strokeLinecap: "round" } as const;
const F = (c: string) => ({ fill: `var(--${c})`, stroke: "currentColor", strokeWidth: 1.5, strokeLinejoin: "round" }) as const;

/** Isometric box helper: x,y = top-front vertex; w,d = widths along the two axes; h = height. */
function IsoBox({ x, y, w, d, h, top, left, right }: { x: number; y: number; w: number; d: number; h: number; top?: string; left?: string; right?: string }) {
  const k = 0.5; // 30° projection: dy = dx * tan(30°) ≈ 0.577, use 0.5 for crisp pixels
  const tx = x,
    ty = y;
  const rx = x + w,
    ry = y - w * k;
  const lx = x - d,
    ly = y - d * k;
  const bx = x + w - d,
    by = y - (w + d) * k;
  return (
    <g>
      <polygon points={`${tx},${ty} ${rx},${ry} ${bx},${by} ${lx},${ly}`} {...(top ? F(top) : S)} />
      <polygon points={`${lx},${ly} ${tx},${ty} ${tx},${ty + h} ${lx},${ly + h}`} {...(left ? F(left) : S)} />
      <polygon points={`${tx},${ty} ${rx},${ry} ${rx},${ry + h} ${tx},${ty + h}`} {...(right ? F(right) : S)} />
    </g>
  );
}

const figures: Record<HairlineFigure, { viewBox: string; body: React.ReactNode }> = {
  rooms: {
    viewBox: "0 0 320 200",
    body: (
      <g>
        {[0, 1, 2, 3].map((i) => (
          <g key={i}>
            <rect x={14 + i * 78} y={30} width={56} height={44} rx={4} {...S} />
            <line x1={22 + i * 78} y1={44} x2={54 + i * 78} y2={44} {...S} opacity={0.5} />
            <line x1={22 + i * 78} y1={54} x2={46 + i * 78} y2={54} {...S} opacity={0.5} />
          </g>
        ))}
        {[0, 1, 2, 3].map((i) => (
          <g key={i}>
            <rect x={14 + i * 78} y={126} width={56} height={44} rx={4} {...S} />
            <line x1={22 + i * 78} y1={140} x2={50 + i * 78} y2={140} {...S} opacity={0.5} />
            <line x1={22 + i * 78} y1={150} x2={58 + i * 78} y2={150} {...S} opacity={0.5} />
          </g>
        ))}
        <path d="M70 52 C 120 52, 110 148, 170 148" {...S} strokeDasharray="3 5" opacity={0.6} />
        <path d="M148 52 C 200 52, 190 148, 248 148" {...S} strokeDasharray="3 5" opacity={0.6} />
        <path d="M226 52 C 260 52, 240 148, 92 148" {...S} strokeDasharray="3 5" opacity={0.6} />
        <circle cx={160} cy={100} r={9} {...F("glow")} />
        <circle cx={160} cy={100} r={2} fill="currentColor" />
      </g>
    ),
  },
  stack: {
    viewBox: "0 0 320 220",
    body: (
      <g>
        {/* base slab */}
        <IsoBox x={120} y={190} w={160} d={100} h={14} top="stone" left="stone-hatch" right="stone" />
        {/* zone floor plates */}
        <polygon points="60,150 110,125 150,145 100,170" {...F("ion")} />
        <polygon points="120,120 170,95 210,115 160,140" {...F("tritium")} />
        <polygon points="180,90 230,65 270,85 220,110" {...F("transmute")} />
        {/* parts */}
        <IsoBox x={100} y={150} w={34} d={24} h={30} top="ion" />
        <circle cx={166} cy={108} r={14} {...F("tritium")} />
        <circle cx={166} cy={108} r={20} {...S} opacity={0.4} />
        <IsoBox x={218} y={92} w={30} d={30} h={44} top="transmute" />
        {/* beam */}
        <line x1={134} y1={140} x2={152} y2={114} {...S} />
        <line x1={180} y1={102} x2={206} y2={88} {...S} />
        <circle cx={152} cy={114} r={5} {...F("glow")} />
        {/* particles */}
        {[
          [84, 136],
          [92, 160],
          [76, 150],
        ].map(([cx, cy]) => (
          <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={3} {...F("ion-deep")} />
        ))}
      </g>
    ),
  },
  loop: {
    viewBox: "0 0 320 200",
    body: (
      <g>
        <path d="M60 100 a100 70 0 1 1 200 0 a100 70 0 1 1 -200 0" {...S} strokeDasharray="2 6" opacity={0.5} />
        <rect x={132} y={16} width={56} height={30} rx={6} {...F("ion")} />
        <rect x={234} y={85} width={56} height={30} rx={6} {...F("tritium")} />
        <rect x={132} y={154} width={56} height={30} rx={6} {...F("transmute")} />
        <rect x={30} y={85} width={56} height={30} rx={6} {...F("materials")} />
        <path d="M196 40 L226 80" {...S} markerEnd="url(#hl-arrow)" />
        <path d="M258 118 L204 154" {...S} markerEnd="url(#hl-arrow)" />
        <path d="M128 164 L80 120" {...S} markerEnd="url(#hl-arrow)" />
        <path d="M80 82 L128 44" {...S} markerEnd="url(#hl-arrow)" />
        <circle cx={160} cy={100} r={14} {...F("glow")} />
        <circle cx={160} cy={100} r={3} fill="currentColor" />
      </g>
    ),
  },
  container: {
    viewBox: "0 0 320 220",
    body: (
      <g>
        <IsoBox x={120} y={180} w={150} d={90} h={18} top="stone" left="stone-hatch" right="stone" />
        <IsoBox x={120} y={166} w={120} d={70} h={70} top="paper" />
        <polygon points="60,140 110,115 150,135 100,160" {...F("ion")} opacity={0.9} />
        <polygon points="110,115 160,90 200,110 150,135" {...F("tritium")} opacity={0.9} />
        <polygon points="160,90 210,65 250,85 200,110" {...F("transmute")} opacity={0.9} />
        <polygon points="100,160 150,135 190,155 140,180" {...F("materials")} opacity={0.9} />
        <line x1={160} y1={30} x2={160} y2={62} {...S} />
        <circle cx={160} cy={24} r={6} {...F("glow")} />
      </g>
    ),
  },
  agent: {
    viewBox: "0 0 320 200",
    body: (
      <g>
        <circle cx={160} cy={100} r={26} {...F("glow")} />
        <circle cx={160} cy={100} r={4} fill="currentColor" />
        {[
          [50, 40, "ion"],
          [270, 40, "tritium"],
          [50, 160, "transmute"],
          [270, 160, "materials"],
          [160, 22, "stone"],
          [160, 178, "stone"],
        ].map(([x, y, z]) => (
          <g key={`${x}-${y}`}>
            <line x1={160} y1={100} x2={x as number} y2={y as number} {...S} opacity={0.5} />
            <rect x={(x as number) - 22} y={(y as number) - 12} width={44} height={24} rx={5} {...F(z as string)} />
          </g>
        ))}
      </g>
    ),
  },
  ports: {
    viewBox: "0 0 320 200",
    body: (
      <g>
        <rect x={110} y={40} width={100} height={120} rx={8} {...F("stone")} />
        {[60, 85, 110, 135].map((y, i) => (
          <g key={y}>
            <rect x={118} y={y - 6} width={16} height={12} rx={2} {...F(["ion", "tritium", "transmute", "materials"][i])} />
            <line x1={118} y1={y} x2={40} y2={y} {...S} />
            <circle cx={36} cy={y} r={4} {...S} />
            <rect x={186} y={y - 6} width={16} height={12} rx={2} {...F(["materials", "transmute", "tritium", "ion"][i])} />
            <line x1={202} y1={y} x2={280} y2={y} {...S} />
            <circle cx={284} cy={y} r={4} {...S} />
          </g>
        ))}
      </g>
    ),
  },
  shield: {
    viewBox: "0 0 320 200",
    body: (
      <g>
        <path d="M160 26 L228 50 V104 C228 142 196 166 160 178 C124 166 92 142 92 104 V50 Z" {...F("stone")} />
        <path d="M160 48 L208 65 V104 C208 130 186 148 160 158 C134 148 112 130 112 104 V65 Z" {...S} opacity={0.5} />
        <rect x={140} y={88} width={40} height={30} rx={4} {...F("ion")} />
        <path d="M148 88 V78 a12 12 0 0 1 24 0 V88" {...S} />
        <circle cx={160} cy={103} r={3} fill="currentColor" />
      </g>
    ),
  },
  grid: {
    viewBox: "0 0 320 200",
    body: (
      <g>
        {Array.from({ length: 6 }).map((_, i) => (
          <line key={`v${i}`} x1={40 + i * 48} y1={20} x2={40 + i * 48} y2={180} {...S} opacity={0.25} />
        ))}
        {Array.from({ length: 4 }).map((_, i) => (
          <line key={`h${i}`} x1={40} y1={36 + i * 48} x2={280} y2={36 + i * 48} {...S} opacity={0.25} />
        ))}
        <rect x={40} y={36} width={96} height={48} {...F("ion")} />
        <rect x={136} y={84} width={48} height={96} {...F("tritium")} />
        <rect x={184} y={36} width={96} height={48} {...F("transmute")} />
        <rect x={40} y={132} width={96} height={48} {...F("materials")} />
      </g>
    ),
  },
  brain: {
    viewBox: "0 0 320 200",
    body: (
      <g>
        <path
          d="M110 70 C 100 40, 150 30, 160 55 C 170 30, 220 40, 210 70 C 240 80, 235 125, 205 130 C 215 160, 165 170, 160 145 C 155 170, 105 160, 115 130 C 85 125, 80 80, 110 70 Z"
          {...F("stone")}
        />
        <path d="M160 55 V145" {...S} opacity={0.5} />
        <circle cx={135} cy={85} r={6} {...F("ion")} />
        <circle cx={185} cy={85} r={6} {...F("tritium")} />
        <circle cx={135} cy={120} r={6} {...F("transmute")} />
        <circle cx={185} cy={120} r={6} {...F("materials")} />
        <path d="M135 85 L185 120 M185 85 L135 120" {...S} opacity={0.5} />
        <circle cx={160} cy={102} r={8} {...F("glow")} />
      </g>
    ),
  },
  layers: {
    viewBox: "0 0 320 220",
    body: (
      <g>
        <polygon points="160,196 290,131 160,66 30,131" {...F("stone")} />
        <polygon points="160,160 290,95 160,30 30,95" {...F("paper")} />
        <polygon points="110,120 160,95 210,120 160,145" {...F("ion")} />
        <polygon points="60,95 110,70 160,95 110,120" {...F("tritium")} />
        <polygon points="160,95 210,70 260,95 210,120" {...F("transmute")} />
        <polygon points="110,70 160,45 210,70 160,95" {...F("materials")} />
      </g>
    ),
  },
};

function Hairline({ figure, stroke, title, className, ...props }: HairlineProps) {
  const f = figures[figure];
  return (
    <svg
      data-slot="hairline"
      data-figure={figure}
      viewBox={f.viewBox}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      className={cn(hairlineVariants({ stroke }), className)}
      {...props}
    >
      {title ? <title>{title}</title> : null}
      <defs>
        <marker id="hl-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0 0 L10 5 L0 10" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" />
        </marker>
      </defs>
      {f.body}
    </svg>
  );
}

export { Hairline, hairlineVariants };
