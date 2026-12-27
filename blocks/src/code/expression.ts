/** Finding `{{ .. }}` in a text. Without React. */
export interface ExpressionSuggestion {
  /** Such as `steps.read_mail.subject`. */
  path: string;
  /** Such as `text` or `list`. */
  kind?: string;
  /** A value that it had, shortened. */
  sample?: string;
}
export interface Piece {
  text: string;
  code: boolean;
  /** It has no end yet. */
  open?: boolean;
}

/** Where the expression that begins here ends, also behind texts with `}}` in them. */
function endOf(text: string, from: number): number | undefined {
  let quote = "";
  for (let i = from + 2; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "}" && text[i + 1] === "}") return i + 2;
  }
  return undefined;
}
export function piecesOf(text: string): Piece[] {
  const out: Piece[] = [];
  let at = 0;
  while (at < text.length) {
    const from = text.indexOf("{{", at);
    if (from < 0) break;
    if (from > at) out.push({ text: text.slice(at, from), code: false });
    // An open one ends where the next one begins, so that a mistake does not color everything.
    const next = text.indexOf("{{", from + 2);
    const end = endOf(text, from);
    if (end !== undefined && !(next >= 0 && next < end && !/["']/.test(text.slice(from, next)))) {
      out.push({ text: text.slice(from, end), code: true });
      at = end;
    } else {
      at = next >= 0 ? next : text.length;
      out.push({ text: text.slice(from, at), code: true, open: true });
    }
  }
  if (at < text.length) out.push({ text: text.slice(at), code: false });
  return out;
}
export const hasExpression = (v: unknown): v is string => typeof v === "string" && v.includes("{{");

export interface Word {
  from: number;
  to: number;
  text: string;
}
/** The path that is being written at the cursor. Undefined: not in an expression, or this is no place for a path. */
export function wordAt(text: string, cursor: number): Word | undefined {
  let at = 0;
  for (const p of piecesOf(text)) {
    const end = at + p.text.length;
    if (p.code && cursor >= at + 2 && (p.open ? cursor <= end : cursor <= end - 2)) {
      const before = text.slice(at + 2, cursor);
      if ((before.replace(/\\./g, "").match(/"/g)?.length ?? 0) % 2) return undefined;
      const word = before.match(/[\p{L}\p{N}_.]*(?:\[(?:\d*|'[^']*'?)\]?[\p{L}\p{N}_.]*)*$/u)![0];
      if (/(?:\||'|\d)\s*$/.test(before.slice(0, before.length - word.length))) return undefined;
      const rest = text.slice(cursor, p.open ? end : end - 2).match(/^[\p{L}\p{N}_.]*/u)![0];
      return { from: cursor - word.length, to: cursor + rest.length, text: word };
    }
    at = end;
  }
  return undefined;
}
/** Puts a path in at the cursor, with what is missing around it. */
export function putPath(text: string, cursor: number, path: string): { text: string; cursor: number } {
  const word = wordAt(text, cursor);
  if (!word) {
    let at = 0;
    for (const p of piecesOf(text)) {
      const end = at + p.text.length;
      // In an expression, but not at a place for a path: put it there anyway.
      if (p.code && cursor >= at + 2 && cursor <= end - 2) return { text: text.slice(0, cursor) + path + text.slice(cursor), cursor: cursor + path.length };
      at = end;
    }
    const all = `{{ ${path} }}`;
    return { text: text.slice(0, cursor) + all + text.slice(cursor), cursor: cursor + all.length };
  }
  const before = text.slice(0, word.from).replace(/\{\{$/, "{{ ");
  const rest = text.slice(word.to);
  const closed = piecesOf(text.slice(text.lastIndexOf("{{", word.from), text.length))[0]?.open !== true;
  const after = closed ? rest.replace(/^\}\}/, " }}") : ` }}${rest.replace(/^ /, "")}`;
  return { text: before + path + after, cursor: before.length + path.length + (closed ? 0 : 3) };
}
/** The best first: beginning with it, then a part that begins with it, then anywhere. */
export function fitting(all: readonly ExpressionSuggestion[], word: string, most = 50): ExpressionSuggestion[] {
  const w = word.toLowerCase();
  const rank = (s: ExpressionSuggestion) => {
    const p = s.path.toLowerCase();
    return p.startsWith(w) ? 0 : p.includes(`.${w}`) ? 1 : p.includes(w) ? 2 : 3;
  };
  const ranked = all.map((s) => ({ s, r: rank(s) })).filter((x) => x.r < 3);
  return ranked.sort((a, b) => a.r - b.r).slice(0, most).map((x) => x.s);
}
