import { INK } from "../printTheme";

interface BarProps {
  width?: number;
  height?: number;
  categories: string[];
  series: { name: string; color: string; values: number[] }[];
  yFormat: (n: number) => string;
  labelEvery?: number;
}

/** Grouped (side-by-side) bars, up to ~3 series. Used for the yearly cash-flow view. */
export function PrintBars({ width = 640, height = 200, categories, series, yFormat, labelEvery = 1 }: BarProps) {
  const padL = 44,
    padR = 8,
    padT = 10,
    padB = 22;
  const w = width - padL - padR,
    h = height - padT - padB;
  const yMax = nice(Math.max(1, ...series.flatMap((s) => s.values)));
  const Y = (v: number) => padT + h - (v / yMax) * h;
  const gw = w / Math.max(1, categories.length);
  const groupW = gw * 0.7,
    bw = groupW / Math.max(1, series.length);
  return (
    <svg viewBox={`0 0 ${width} ${height}`} width="100%" style={{ display: "block" }} role="img" aria-label="Yearly cash flow">
      {[0, 0.5, 1].map((t) => (
        <g key={t}>
          <line x1={padL} x2={width - padR} y1={Y(yMax * t)} y2={Y(yMax * t)} stroke={INK.grid} />
          <text x={padL - 6} y={Y(yMax * t) + 3.5} textAnchor="end" fontSize={9} fill={INK.muted}>
            {yFormat(yMax * t)}
          </text>
        </g>
      ))}
      <line x1={padL} x2={width - padR} y1={Y(0)} y2={Y(0)} stroke={INK.line} />
      {categories.map((c, i) => (
        <g key={c + i}>
          {series.map((s, j) => {
            const v = s.values[i] ?? 0,
              x = padL + gw * i + (gw - groupW) / 2 + bw * j;
            return v > 0 ? <rect key={s.name} x={x + 0.5} y={Y(v)} width={Math.max(1, bw - 1)} height={Y(0) - Y(v)} fill={s.color} rx={1} /> : null;
          })}
          {i % labelEvery === 0 ? (
            <text x={padL + gw * i + gw / 2} y={height - 6} textAnchor="middle" fontSize={8.5} fill={INK.muted}>
              {c}
            </text>
          ) : null}
        </g>
      ))}
    </svg>
  );
}

interface HBarProps {
  rows: { label: string; sub?: string; value: number; color: string }[];
  valueFormat: (n: number) => string;
}

/** Horizontal bars with label on the left and value on the right — reads like a ranked list. */
export function PrintHBars({ rows, valueFormat }: HBarProps) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
      {rows.map((r, i) => (
        <div key={i} style={{ display: "grid", gridTemplateColumns: "1fr 110px", alignItems: "center", gap: 8, fontSize: 9.5 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ color: INK.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{r.label}</div>
            <div style={{ height: 7, background: INK.grid, borderRadius: 2, overflow: "hidden", marginTop: 2 }}>
              <div style={{ height: "100%", width: `${(r.value / max) * 100}%`, background: r.color, borderRadius: 2 }} />
            </div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{ fontVariantNumeric: "tabular-nums", fontWeight: 600, color: INK.text }}>{valueFormat(r.value)}</div>
            {r.sub ? <div style={{ fontSize: 8, color: INK.muted }}>{r.sub}</div> : null}
          </div>
        </div>
      ))}
    </div>
  );
}

function nice(v: number): number {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v))),
    n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}
