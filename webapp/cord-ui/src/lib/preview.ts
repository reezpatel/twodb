import { rgbaToThumbHash, thumbHashToDataURL } from "thumbhash";

const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/=+$/, "");
const decode = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** About 30 letters that become a blurred picture. At most 100 pixels wide and high. */
export const blurredText = (width: number, height: number, rgba: Uint8ClampedArray) => encode(rgbaToThumbHash(width, height, rgba));
const known = new Map<string, string | undefined>();
/** As an address for an `img`. Whatever somebody else sent, it never fails. */
export function blurredPicture(preview: string): string | undefined {
  if (!known.has(preview)) {
    let url: string | undefined;
    try {
      const bytes = decode(preview);
      if (bytes.length >= 5 && bytes.length <= 60) url = thumbHashToDataURL(bytes);
    } catch {
      // Not one of ours.
    }
    if (known.size > 2000) known.clear();
    known.set(preview, url);
  }
  return known.get(preview);
}

export const BARS = 48;
/** How loud a recording is, as 48 digits. `levels` go from 0 to 1. */
export function loudnessText(levels: number[]): string {
  if (!levels.length) return "0".repeat(BARS);
  const bars = Array.from({ length: BARS }, (_, i) => {
    const from = Math.floor((i * levels.length) / BARS);
    return Math.max(...levels.slice(from, Math.max(from + 1, Math.ceil(((i + 1) * levels.length) / BARS))));
  });
  // Most people talk quietly, so the loudest part is the measure.
  const most = Math.max(...bars, 0.02);
  return bars.map((b) => Math.round((b / most) * 9)).join("");
}
export const loudness = (preview: string): number[] => (/^\d{8,100}$/.test(preview) ? [...preview].map((d) => Number(d) / 9) : []);
