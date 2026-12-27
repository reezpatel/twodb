import type { Reference } from "../api/membrain.ts";

const MARK = /<@([0-9A-Za-z]{26})>/g;
const letter = /[\p{L}\p{N}]/u;

/** Something that was chosen with `@`. The text shows its name, and the server gets its id. */
export type Mention = Pick<Reference, "id" | "name">;

/** Two things with the same name need different ones in the text. */
export function nameFor(m: Mention, others: readonly Mention[]): string {
  const plain = m.name.trim().replace(/\s+/g, " ") || "Somebody";
  let name = plain;
  for (let n = 2; others.some((o) => o.name === name && o.id !== m.id); n++) name = `${plain} (${n})`;
  return name;
}
/** `@Compare plans` becomes `<@01K..>` where it was chosen from the list. The longest name that fits counts, and code stays as it is. */
export function withIds(text: string, mentions: readonly Mention[]): string {
  const names = [...mentions].sort((a, b) => b.name.length - a.name.length);
  return text
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]+`)/)
    .map((part, n) => {
      if (n % 2) return part;
      let out = "";
      for (let i = 0; i < part.length; ) {
        const found = part[i] === "@" && !letter.test(part[i - 1] ?? "") ? names.find((m) => part.startsWith(m.name, i + 1) && !letter.test(part[i + 1 + m.name.length] ?? "")) : undefined;
        out += found ? `<@${found.id}>` : part[i];
        i += found ? found.name.length + 1 : 1;
      }
      return out;
    })
    .join("");
}
/** The other way, for changing a message or copying it. */
export function withNames(text: string, names: readonly Mention[]): string {
  return text.replace(MARK, (all, id: string) => {
    const found = names.find((n) => n.id === id);
    return found ? `@${found.name}` : all;
  });
}
/** `1.2 s`, `3 min 5 s`. */
export function lasting(ms: number): string {
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)} s`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min${s % 60 ? ` ${s % 60} s` : ""}` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}
export const count = (n: number) => (n < 1000 ? String(n) : n < 10_000 ? `${(n / 1000).toFixed(1)}k` : n < 1_000_000 ? `${Math.round(n / 1000)}k` : `${(n / 1_000_000).toFixed(1)}M`);
export const several = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
