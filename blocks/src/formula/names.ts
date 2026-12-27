/** Formulas are saved with ids, `{01H..} * 2`, and written with names, `{Price} * 2`. This goes from one to the other. */

export interface Named {
  id: string;
  name: string;
}
/** A piece of a formula. */
export interface Piece {
  is: "name" | "text" | "word" | "number" | "sign" | "space";
  from: number;
  to: number;
}
const WORD = /[\p{L}_][\p{L}\p{N}_]*/uy;
const NUMBER = /[\d.]+/y;
const SPACE = /\s+/uy;
/** Everything belongs to a piece, also what is wrong. */
export function pieces(text: string): Piece[] {
  const out: Piece[] = [];
  let at = 0;
  const reading = (r: RegExp) => ((r.lastIndex = at), r.exec(text)?.[0].length ?? 0);
  while (at < text.length) {
    const from = at;
    const c = text[at]!;
    let is: Piece["is"] = "sign";
    let long = 1;
    if (c === "{") {
      const end = text.indexOf("}", at);
      long = end < 0 ? 1 : end - at + 1;
      is = end < 0 ? "sign" : "name";
    } else if (c === '"' || c === "'") {
      is = "text";
      while (at + long < text.length && text[at + long] !== c) long += text[at + long] === "\\" ? 2 : 1;
      long = Math.min(long + 1, text.length - at);
    } else if ((long = reading(SPACE))) is = "space";
    else if ((long = reading(WORD))) is = "word";
    else if ((long = reading(NUMBER))) is = "number";
    else long = 1;
    at += long;
    out.push({ is, from, to: at });
  }
  return out;
}
/** What stands between the brackets: a name cannot have one itself, and two that are the same are told apart. */
export function labels(all: readonly Named[]): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<string>();
  for (const { id, name } of all) {
    const plain = name.replace(/[{}\s]+/g, " ").trim() || "Untitled";
    let label = plain;
    for (let i = 2; taken.has(label.toLowerCase()); i++) label = `${plain} (${i})`;
    taken.add(label.toLowerCase());
    out.set(id, label);
  }
  return out;
}
/** With names instead of ids. `at`: the same place in both. */
export function toShown(saved: string, all: readonly Named[], at?: number): { text: string; at?: number } {
  const names = labels(all);
  let text = "";
  let place = at === undefined ? undefined : 0;
  for (const p of pieces(saved)) {
    const label = p.is === "name" ? names.get(saved.slice(p.from + 1, p.to - 1)) : undefined;
    if (at !== undefined && at >= p.from) place = text.length + (label === undefined ? Math.min(at - p.from, p.to - p.from) : at >= p.to ? label.length + 2 : 0);
    text += label === undefined ? saved.slice(p.from, p.to) : `{${label}}`;
  }
  return { text, at: place };
}
/** With ids instead of names. `unknown`: a name that nothing has, and where it stands in what was written. */
export function toSaved(shown: string, all: readonly Named[]): { text: string; unknown?: { at: number; name: string } } {
  const ids = new Map([...labels(all)].map(([id, label]) => [label.toLowerCase(), id]));
  const known = new Set(all.map((n) => n.id));
  let unknown: { at: number; name: string } | undefined;
  const text = pieces(shown).map((p) => {
    const part = shown.slice(p.from, p.to);
    if (p.is !== "name") return part;
    const name = part.slice(1, -1).trim();
    const id = known.has(name) ? name : ids.get(name.replace(/\s+/g, " ").toLowerCase());
    if (!id) unknown ??= { at: p.from, name };
    return id ? `{${id}}` : part;
  }).join("");
  return { text, unknown };
}
/** What is being written just before the cursor: the start of a function or, after `{`, of a name. */
export function typedAt(text: string, cursor: number): { from: number; to: number; word: string; name: boolean } | undefined {
  const open = text.lastIndexOf("{", cursor - 1);
  if (open >= 0 && !text.slice(open, cursor).includes("}") && !inText(text, open)) {
    const close = text.indexOf("}", cursor);
    const next = text.indexOf("{", cursor);
    const closed = close >= 0 && (next < 0 || close < next) && /^[^"'(),]*$/.test(text.slice(cursor, close));
    return { from: open, to: closed ? close + 1 : cursor, word: text.slice(open + 1, cursor).trim(), name: true };
  }
  const p = pieces(text).find((p) => p.from < cursor && cursor <= p.to);
  return p?.is === "word" ? { from: p.from, to: p.to, word: text.slice(p.from, cursor), name: false } : undefined;
}
const inText = (text: string, at: number) => pieces(text).some((p) => p.is === "text" && p.from < at && at < p.to);
/** From where to where a mistake is marked: to the end of its piece. */
export function pieceAt(text: string, at: number): { from: number; to: number } {
  const all = pieces(text).filter((p) => p.is !== "space");
  const p = all.find((p) => p.from <= at && at < p.to) ?? all.at(-1);
  return p ? { from: p.from, to: p.to } : { from: 0, to: 0 };
}
