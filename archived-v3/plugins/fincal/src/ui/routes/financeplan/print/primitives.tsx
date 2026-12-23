import type { CSSProperties, ReactNode } from "react";
import { INK } from "./printTheme";

export const A4: CSSProperties = {
  width: "210mm",
  minHeight: "297mm",
  padding: "14mm 14mm 12mm",
  background: "#fff",
  color: INK.text,
  position: "relative",
  display: "flex",
  flexDirection: "column",
};

/** One A4 page. `num` prints a footer with page number + plan date. */
export function Page({
  num,
  total,
  title,
  date,
  children,
  style,
}: {
  num: number;
  total: number;
  title: string;
  date: string;
  children: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <section className="fp-page" style={{ ...A4, ...style }}>
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "baseline",
          borderBottom: `2px solid ${INK.text}`,
          paddingBottom: 4,
          marginBottom: 12,
        }}
      >
        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.3 }}>{title}</div>
        <div style={{ fontSize: 8.5, color: INK.muted }}>Fincal · Finance plan · {date}</div>
      </header>
      <div style={{ flex: 1 }}>{children}</div>
      <footer
        style={
          {
            marginTop: "auto",
            paddingTop: 8,
            borderTop: `1px solid ${INK.line}`,
            display: "flex",
            justifyContent: "space-between",
            fontSize: 7.5,
            color: INK.muted,
          } as CSSProperties
        }
      >
        <span>Figures in nominal rupees unless marked "today's money". Not investment advice.</span>
        <span>
          Page {num} of {total}
        </span>
      </footer>
    </section>
  );
}

export function H2({ children, note }: { children: ReactNode; note?: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", margin: "10px 0 6px" }}>
      <h2 style={{ fontSize: 11, fontWeight: 700, margin: 0, textTransform: "uppercase", letterSpacing: 0.6 }}>{children}</h2>
      {note ? <span style={{ fontSize: 8, color: INK.muted }}>{note}</span> : null}
    </div>
  );
}

export function Box({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <div style={{ border: `1px solid ${INK.line}`, borderRadius: 4, padding: 10, background: "#fff", ...style }}>{children}</div>;
}

export const th: CSSProperties = {
  textAlign: "left",
  fontSize: 8,
  fontWeight: 700,
  color: INK.muted,
  textTransform: "uppercase",
  letterSpacing: 0.4,
  padding: "4px 6px",
  borderBottom: `1.5px solid ${INK.text}`,
  whiteSpace: "nowrap",
};
export const td: CSSProperties = {
  fontSize: 8.8,
  padding: "3px 6px",
  borderBottom: `1px solid ${INK.grid}`,
  verticalAlign: "top",
  fontVariantNumeric: "tabular-nums",
};
export const num = (v: number | null | undefined, digits = 0): string =>
  v === null || v === undefined ? "—" : v.toLocaleString("en-IN", { maximumFractionDigits: digits, minimumFractionDigits: digits });

/** A 4-up KPI strip: big number, label, optional sub-line. */
export function Kpis({ items }: { items: { label: string; value: string; sub?: string; tone?: "primary" | "accent" | "warn" | "danger" }[] }) {
  const tone = { primary: INK.primaryDark, accent: INK.accent, warn: INK.warn, danger: INK.danger };
  return (
    <div style={{ display: "grid", gridTemplateColumns: `repeat(${items.length}, 1fr)`, gap: 8 }}>
      {items.map((it, i) => (
        <div
          key={i}
          style={{
            border: `1px solid ${INK.line}`,
            borderLeft: `4px solid ${tone[it.tone ?? "primary"]}`,
            borderRadius: 4,
            padding: "8px 10px",
            background: INK.fill,
          }}
        >
          <div style={{ fontSize: 7.5, textTransform: "uppercase", letterSpacing: 0.5, color: INK.muted }}>{it.label}</div>
          <div style={{ fontSize: 16, fontWeight: 800, lineHeight: 1.15, color: INK.text, fontVariantNumeric: "tabular-nums" }}>{it.value}</div>
          {it.sub ? <div style={{ fontSize: 8, color: INK.muted, marginTop: 2 }}>{it.sub}</div> : null}
        </div>
      ))}
    </div>
  );
}
