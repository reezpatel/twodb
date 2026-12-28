/** One in each line. */
export const linesOf = (t: string) => t.split("\n").map((l) => l.trim()).filter(Boolean);
/** `NAME=value` in each line. */
export const pairsOf = (t: string, sign: "=" | ":") => Object.fromEntries(linesOf(t).map((l) => { const i = l.indexOf(sign); return i < 0 ? [l, ""] : [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
export const pairsText = (o: Record<string, string>, sign: "=" | ": ") => Object.entries(o).map(([k, v]) => k + sign + v).join("\n");
