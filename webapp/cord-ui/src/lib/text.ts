/** What is inside the text of a message. A mention is saved as `<@id>` or `<@all>`; while writing, people see and type names. */
export interface Named {
  id: string;
  name: string;
}
const letter = /[\p{L}\p{N}]/u;
const MARK = /<@([0-9A-Za-z]{26}|all)>/g;

/** One name for each. If two have the same, the second one gets a number. */
export function namesOf(people: Named[]): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set(["all"]);
  for (const p of people) {
    const plain = p.name.trim().replace(/\s+/g, " ") || "Somebody";
    let name = plain;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${plain} (${n})`;
    used.add(name.toLowerCase());
    out.set(p.id, name);
  }
  return out;
}
/** `<@01MAJ..>` becomes `@Asha Rao`, if somebody has this id. */
export function withNames(text: string, people: Named[]): string {
  const names = namesOf(people);
  return text.replace(MARK, (all, id: string) => (id === "all" ? "@all" : names.has(id) ? "@" + names.get(id) : all));
}
/** The other way. The longest name that fits counts. `all` says whether everybody can be mentioned here. */
export function withIds(text: string, people: Named[], all: boolean): string {
  const names = [...namesOf(people), ...(all ? [["all", "all"] as [string, string]] : [])].sort((a, b) => b[1].length - a[1].length);
  let out = "";
  // Code stays as it is.
  for (const [i, part] of text.split(/(```[\s\S]*?(?:```|$)|`[^`\n]+`)/).entries()) {
    if (i % 2) {
      out += part;
      continue;
    }
    for (let i = 0; i < part.length; ) {
      const begins = part[i] === "@" && !letter.test(part[i - 1] ?? "") && part[i - 1] !== "<";
      const found = begins ? names.find(([, n]) => part.slice(i + 1, i + 1 + n.length).toLowerCase() === n.toLowerCase() && !letter.test(part[i + 1 + n.length] ?? "")) : undefined;
      out += found ? `<@${found[0]}>` : part[i];
      i += found ? found[1].length + 1 : 1;
    }
  }
  return out;
}

/** In one line, without the signs for bold and so on, as in the list of chats. */
export function plain(text: string, nameOf: (id: string) => string): string {
  return text
    .replace(MARK, (_, id: string) => "@" + (id === "all" ? "all" : nameOf(id)))
    .replace(/\[([^\]\n]+)\]\((?:https?:|mailto:)[^)\s]*\)/g, "$1")
    .replace(/(?<![\p{L}\p{N}])[*_~`]+(?=\S)|(?<=\S)[*_~`]+(?![\p{L}\p{N}])/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** One to three emoji and nothing else: they are shown large. */
export function onlyEmoji(text: string): boolean {
  const t = text.replace(/\s/g, "");
  if (!t || t.length > 60 || !/^(\p{RGI_Emoji})+$/v.test(t)) return false;
  return [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(t)].length <= 3;
}
export const isEmoji = (text: string) => /^\p{RGI_Emoji}$/v.test(text);
