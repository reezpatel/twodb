/** Fixed ink palette for the printed document — independent of light/dark theme, prints well in grayscale. */
export const INK = {
  text: "#1f1d1a",
  muted: "#5f5b54",
  line: "#cfc8b8",
  grid: "#e6e2d8",
  fill: "#f4f1ea",
  /** Accent tones; distinct enough to read on a B/W laser printer (ordered dark → light). */
  primary: "#4f63ad",
  primaryDark: "#37478a",
  accent: "#3f8a5c",
  warn: "#b4791f",
  danger: "#c8323f",
  grey: "#9a948a",
  light: "#d9d4c8",
};

/** Compact Indian-notation number: 18,78,77,898 → "18.8 Cr"; 1,43,055 → "1.43 L"; 950 → "950". */
export function short(n: number, digits = 2): string {
  const a = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (a >= 1e7) return `${sign}${(a / 1e7).toFixed(digits)} Cr`;
  if (a >= 1e5) return `${sign}${(a / 1e5).toFixed(digits)} L`;
  if (a >= 1e3) return `${sign}${(a / 1e3).toFixed(a >= 1e4 ? 0 : 1)} K`;
  return `${sign}${Math.round(a)}`;
}

/** Full Indian grouping without the currency symbol: 18,78,77,898. */
export function grouped(n: number): string {
  return Math.round(n).toLocaleString("en-IN");
}

export const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
