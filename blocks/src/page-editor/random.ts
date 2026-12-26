/** For tests: the same numbers again for the same seed. */
import { LINES, MARKS, type PageBlock, type Piece } from "./content.ts";

export function random(seed: number): () => number {
  let a = seed * 7919 + 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const pick = <T>(r: () => number, all: readonly T[]): T => all[Math.floor(r() * all.length)]!;

let last = 0;
export function randomBlocks(r: () => number, count: number): PageBlock[] {
  const text = () =>
    Array.from({ length: Math.floor(r() * 4) }, (): Piece => {
      const x = r();
      if (x < 0.1) return { page: "p" + Math.floor(r() * 3) };
      if (x < 0.2) return { break: true };
      return { text: pick(r, ["a", "word ", "två", "👋", " "]), marks: MARKS.filter(() => r() < 0.2), ...(r() < 0.15 ? { link: "https://a.b" } : {}) };
    });
  return Array.from({ length: count }, () => {
    const kind = pick(r, [...LINES, "text", "text", "code", "divider", "image"]);
    const content: Record<string, unknown> = kind === "code" ? { code: pick(r, ["", "a\nb", "x "]), language: "" } : kind === "divider" ? {} : kind === "image" ? { file: "f", name: "a.png" } : { text: text(), level: 1 + Math.floor(r() * 3), done: r() < 0.5, icon: "💡" };
    return { id: `r${++last}`, kind, depth: Math.floor(r() * 4), content };
  });
}
