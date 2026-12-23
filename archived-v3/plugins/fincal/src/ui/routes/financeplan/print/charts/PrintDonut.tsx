import { INK, short } from "../printTheme";

interface Props {
  size?: number;
  slices: { name: string; value: number; color: string }[];
  centerTitle: string;
  centerValue: string;
}

/** Static donut with a centred total and a side legend (name, value, %). */
export function PrintDonut({ size = 132, slices, centerTitle, centerValue }: Props) {
  const total = slices.reduce((s, x) => s + Math.max(0, x.value), 0);
  const r = 15.9155,
    C = 2 * Math.PI * r;
  let acc = 0;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
      <div style={{ position: "relative", width: size, height: size, flex: "none" }}>
        <svg viewBox="0 0 36 36" width={size} height={size} style={{ transform: "rotate(-90deg)" }}>
          <circle cx={18} cy={18} r={r} fill="none" stroke={INK.grid} strokeWidth={4.5} />
          {slices
            .filter((s) => s.value > 0)
            .map((s) => {
              const len = (s.value / Math.max(1e-9, total)) * C,
                off = acc;
              acc += len;
              return (
                <circle
                  key={s.name}
                  cx={18}
                  cy={18}
                  r={r}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={4.5}
                  strokeDasharray={`${len} ${C - len}`}
                  strokeDashoffset={-off}
                />
              );
            })}
        </svg>
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            textAlign: "center",
          }}
        >
          <div style={{ fontSize: 7.5, letterSpacing: 0.4, textTransform: "uppercase", color: INK.muted }}>{centerTitle}</div>
          <div style={{ fontSize: 13, fontWeight: 700, color: INK.text }}>{centerValue}</div>
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 9.5, flex: 1, minWidth: 0 }}>
        {slices.map((s) => (
          <div key={s.name} style={{ display: "grid", gridTemplateColumns: "10px 1fr auto", alignItems: "center", gap: 6 }}>
            <span style={{ width: 9, height: 9, borderRadius: 2, background: s.color, display: "inline-block" }} />
            <span style={{ color: INK.text, lineHeight: 1.25 }}>
              {s.name}
              <span style={{ color: INK.muted }}> · {total > 0 ? ((s.value / total) * 100).toFixed(0) : 0}%</span>
            </span>
            <span style={{ fontVariantNumeric: "tabular-nums", color: INK.text, fontWeight: 600, whiteSpace: "nowrap" }}>{short(s.value)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
