import { INK } from "../printTheme";

interface Props {
  width?: number;
  height?: number;
  points: { x: number; y: number }[];
  retireX?: number;
  events?: { x: number; label: string; row?: number }[];
  yTicks?: number;
  yFormat: (n: number) => string;
  xTicks: number[];
  xLabel: (x: number) => string;
}

/** Static corpus-over-age area chart. Saving phase solid + filled, retirement phase lighter; milestone markers for big expenses. */
export function PrintAreaChart({ width = 640, height = 220, points, retireX, events = [], yTicks = 4, yFormat, xTicks, xLabel }: Props) {
  const padL = 44,
    padR = 10,
    padT = 12,
    padB = 22;
  const w = width - padL - padR,
    h = height - padT - padB;
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y);
  const x0 = Math.min(...xs),
    x1 = Math.max(...xs),
    yMax = niceMax(Math.max(...ys, 1));
  const X = (x: number) => padL + ((x - x0) / Math.max(1e-9, x1 - x0)) * w;
  const Y = (y: number) => padT + h - (y / yMax) * h;
  const split = retireX !== undefined ? points.findIndex((p) => p.x >= retireX) : -1;
  const saving = split > 0 ? points.slice(0, split + 1) : points;
  const retired = split > 0 ? points.slice(split) : [];
  const line = (ps: typeof points) => ps.map((p, i) => `${i === 0 ? "M" : "L"}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join(" ");
  const area = (ps: typeof points) => (ps.length ? `${line(ps)} L${X(ps.at(-1)!.x).toFixed(1)},${Y(0)} L${X(ps[0]!.x).toFixed(1)},${Y(0)} Z` : "");
  return (
    <svg viewBox={`0 0 ${width} ${height}`} width="100%" style={{ display: "block" }} role="img" aria-label="Corpus by age">
      {Array.from({ length: yTicks + 1 }, (_, i) => yMax * (i / yTicks)).map((v) => (
        <g key={v}>
          <line x1={padL} x2={width - padR} y1={Y(v)} y2={Y(v)} stroke={INK.grid} strokeWidth={1} />
          <text x={padL - 6} y={Y(v) + 3.5} textAnchor="end" fontSize={9} fill={INK.muted}>
            {yFormat(v)}
          </text>
        </g>
      ))}
      <line x1={padL} x2={width - padR} y1={Y(0)} y2={Y(0)} stroke={INK.line} />
      {retireX !== undefined ? <line x1={X(retireX)} x2={X(retireX)} y1={padT} y2={Y(0)} stroke={INK.muted} strokeDasharray="3 3" /> : null}
      {area(saving) ? <path d={area(saving)} fill={INK.primary} opacity={0.14} /> : null}
      {area(retired) ? <path d={area(retired)} fill={INK.grey} opacity={0.12} /> : null}
      <path d={line(saving)} fill="none" stroke={INK.primaryDark} strokeWidth={2} strokeLinejoin="round" />
      {retired.length ? <path d={line(retired)} fill="none" stroke={INK.grey} strokeWidth={2} strokeDasharray="5 3" strokeLinejoin="round" /> : null}
      {events.map((e, i) => {
        // Labels sit in two staggered rows above the axis so neighbours (e.g. goals in the same year) don't overlap.
        const stem = 10 + (e.row ?? 0) * 10;
        return (
          <g key={i}>
            <line x1={X(e.x)} x2={X(e.x)} y1={Y(0)} y2={Y(0) - stem} stroke={INK.danger} strokeWidth={1.5} />
            <circle cx={X(e.x)} cy={Y(0) - stem - 2} r={2.4} fill={INK.danger} />
            <text x={X(e.x)} y={Y(0) - stem - 6} textAnchor="middle" fontSize={7.5} fill={INK.danger}>
              {e.label}
            </text>
          </g>
        );
      })}
      {xTicks.map((t) => (
        <text key={t} x={X(t)} y={height - 6} textAnchor="middle" fontSize={9} fill={INK.muted}>
          {xLabel(t)}
        </text>
      ))}
      {retireX !== undefined ? (
        <text x={X(retireX) + 4} y={padT + 9} fontSize={8.5} fill={INK.muted}>
          retire
        </text>
      ) : null}
    </svg>
  );
}

export function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v))),
    n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}
