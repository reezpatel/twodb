import type { CommandInfo, FoundFile, PromptPart, PromptPartInput } from "../api/worker.ts";

/** Something of the app itself in the list for `/`. It is never sent to the agent. */
export interface AppAction {
  name: string;
  description: string;
  run: () => void;
}
/** One line of the list for `/`. */
export interface Offer {
  /** As it is written, without the `/`. */
  name: string;
  description: string;
  hint: string | null;
  group: "agent" | "prompt" | "app";
  run?: () => void;
}

/** What `/` offers. If a saved prompt has the name of a command, it is written `/prompt:name`; the agent is asked first. */
export function offers(commands: readonly CommandInfo[], actions: readonly AppAction[]): Offer[] {
  const taken = new Set(commands.filter((c) => !c.prompt).map((c) => c.name));
  return [
    ...commands.filter((c) => !c.prompt).map((c): Offer => ({ name: c.name, description: c.description, hint: c.hint, group: "agent" })),
    ...commands.filter((c) => c.prompt).map((c): Offer => ({ name: taken.has(c.name) ? `prompt:${c.name}` : c.name, description: c.description, hint: c.hint, group: "prompt" })),
    ...actions.map((a): Offer => ({ name: a.name, description: a.description, hint: null, group: "app", run: a.run })),
  ];
}
/** Name first, then description. */
export function filter(all: readonly Offer[], typed: string): Offer[] {
  const t = typed.toLowerCase();
  const rank = (o: Offer) => {
    const name = o.name.toLowerCase();
    if (name.startsWith(t)) return 0;
    if (name.split(/[-_:./ ]/).some((w) => w.startsWith(t))) return 1;
    if (name.includes(t)) return 2;
    return t.length > 1 && o.description.toLowerCase().includes(t) ? 3 : 4;
  };
  return all.map((o) => [rank(o), o] as const).filter(([r]) => r < 4).sort((a, b) => a[0] - b[0]).map(([, o]) => o);
}

/** What is being typed at the cursor. */
export type Typing = { sign: "/" | "@"; from: number; text: string };
/** `/` only at the start of a message, `@` at the start of each word. After an e-mail address there is no list. */
export function typing(text: string, cursor: number): Typing | undefined {
  const before = text.slice(0, cursor);
  const command = before.match(/^\/([^\s/]*)$/);
  if (command) return { sign: "/", from: 0, text: command[1]! };
  const file = before.match(/(?:^|[\s([{,;"'])@([^\s@]*)$/u);
  return file ? { sign: "@", from: cursor - file[1]!.length - 1, text: file[1]! } : undefined;
}

/** Whether `/name` could be a place on the disk: it is then only text. */
export const commandOf = (text: string) => text.match(/^\/([^\s/]+)(?:\s|$)/)?.[1];

/** Something that was chosen with `@`, and how it is written in the text. */
export interface Mention {
  written: string;
  part: PromptPartInput;
}
/** How a path is written in the text. With a space in it, it needs quotes. */
export const written = (path: string) => (/[\s"]/.test(path) ? `@"${path}"` : `@${path}`);
export const mentionOf = (f: FoundFile): Mention => ({ written: written(f.path), part: { type: "file", path: f.path } });
export const DIFF: Mention = { written: "@diff", part: { type: "diff" } };

/**
 * The parts of a message, in the order of the text. Only what was chosen from the list becomes a link, so that `@home` in a
 * text stays what it is. `@src/a.rs:10-40` stands for these lines.
 */
export function partsOf(text: string, mentions: readonly Mention[], files: readonly PromptPartInput[] = []): PromptPartInput[] {
  const all: PromptPartInput[] = [];
  const add = (t: string) => {
    const last = all.at(-1);
    if (last?.type === "text") last.text += t;
    else if (t) all.push({ type: "text", text: t });
  };
  // Longer ones first: `@src/a.rs` is also the start of `@src/a.rst`.
  const known = [...mentions].sort((a, b) => b.written.length - a.written.length);
  for (let i = 0; i < text.length; ) {
    const at = text.indexOf("@", i);
    if (at < 0) {
      add(text.slice(i));
      break;
    }
    add(text.slice(i, at));
    const m = known.find((m) => text.startsWith(m.written, at) && ends(text, at + m.written.length));
    if (!m) {
      add("@");
      i = at + 1;
      continue;
    }
    i = at + m.written.length;
    const lines = m.part.type === "file" && !m.part.path.endsWith("/") ? text.slice(i).match(/^:([1-9]\d{0,6})(?:-([1-9]\d{0,6}))?(?!\d)/) : null;
    if (lines && m.part.type === "file") {
      const [a, b] = [Number(lines[1]), Number(lines[2] ?? lines[1])];
      all.push({ ...m.part, lines: [Math.min(a, b), Math.max(a, b)] });
      i += lines[0].length;
    } else all.push(m.part);
  }
  // Spaces around the whole message are not wanted, those beside a link are.
  const [first, last] = [all[0], all.at(-1)];
  if (first?.type === "text") first.text = first.text.trimStart();
  if (last?.type === "text") last.text = last.text.trimEnd();
  return [...all.filter((p) => p.type !== "text" || p.text), ...files];
}
/** `.` and `:` may follow a path at the end of a sentence, and lines after `:`. */
const ends = (text: string, i: number) => !/[\p{L}\p{N}_/-]/u.test(text[i] ?? " ") && !(text[i] === "." && /[\p{L}\p{N}_]/u.test(text[i + 1] ?? " "));

/** The text of a message, to change it again, and what is mentioned in it. */
export function writtenOf(parts: readonly PromptPart[]): { text: string; mentions: Mention[]; files: PromptPart[] } {
  let text = "";
  const mentions: Mention[] = [];
  const files: PromptPart[] = [];
  for (const p of parts) {
    if (p.type === "text") text += p.text;
    else if (p.type === "upload") files.push(p);
    else {
      const m = p.type === "diff" ? DIFF : { written: written(p.path), part: { type: "file" as const, path: p.path } };
      text += m.written + (p.type === "file" && p.lines ? `:${p.lines[0]}${p.lines[1] === p.lines[0] ? "" : `-${p.lines[1]}`}` : "");
      if (!mentions.some((x) => x.written === m.written)) mentions.push(m);
    }
  }
  return { text, mentions, files };
}
