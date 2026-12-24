/** In a saved text, `@` and an id mentions somebody. While writing, people see and type names. */
import type { Member } from "@twodb/app-kit/lib";

type Person = Pick<Member, "user" | "name">;
const letter = /[\p{L}\p{N}]/u;

/** One name for each person. If two have the same, the second one gets a number. */
export function namesOf(people: Person[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of people) {
    let name = p.name.trim().replace(/\s+/g, " ") || "Somebody";
    for (let n = 2; [...out.values()].includes(name); n++) name = `${p.name.trim()} (${n})`;
    out.set(p.user, name);
  }
  return out;
}
/** `@01MAJ..` becomes `@Asha Rao`, if somebody has this id. */
export function withNames(text: string, people: Person[]): string {
  const names = namesOf(people);
  return text.replace(/(?<![\p{L}\p{N}])@([0-9A-Za-z]{26})(?![0-9A-Za-z])/gu, (all, id: string) => ((n) => (n ? "@" + n : all))(names.get(id.toUpperCase())));
}
/** The other way. The longest name that fits counts. */
export function withIds(text: string, people: Person[]): string {
  const names = [...namesOf(people)].sort((a, b) => b[1].length - a[1].length);
  let out = "";
  for (let i = 0; i < text.length; ) {
    const begins = text[i] === "@" && !letter.test(text[i - 1] ?? "");
    const found = begins ? names.find(([, n]) => text.slice(i + 1, i + 1 + n.length).toLowerCase() === n.toLowerCase() && !letter.test(text[i + 1 + n.length] ?? "")) : undefined;
    out += found ? "@" + found[0] : text[i];
    i += found ? found[1].length + 1 : 1;
  }
  return out;
}
