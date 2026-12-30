import QRCode from "qrcode";

export function qrMatrix(text: string, errorCorrectionLevel: "L" | "M" = "M"): boolean[][] {
  const qr = QRCode.create(text, { errorCorrectionLevel });
  const { size, data } = qr.modules;
  return Array.from({ length: size }, (_, y) => Array.from({ length: size }, (_, x) => !!data[y * size + x]));
}
const cache = new Map<string, { size: number; d: string }>();
/** One SVG path per QR: crisp at print DPI and much cheaper than hundreds of bitmap data URLs. */
export function qrPath(text: string, errorCorrectionLevel: "L" | "M" = "M"): { size: number; d: string } {
  const key = `${errorCorrectionLevel}:${text}`, hit = cache.get(key); if (hit) return hit;
  const matrix = qrMatrix(text, errorCorrectionLevel), size = matrix.length;
  let d = "";
  for (let y = 0; y < size; y++) { let x = 0; while (x < size) { if (!matrix[y]![x]) { x++; continue } const start = x; while (x < size && matrix[y]![x]) x++; d += `M${start} ${y}h${x - start}v1h${start - x}z` } }
  const out = { size, d }; if (cache.size > 2000) cache.clear(); cache.set(key, out); return out;
}
