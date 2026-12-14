/**
 * A small Mermaid parser for the shapes agents actually write: `flowchart` /
 * `graph` and `sequenceDiagram`.
 *
 * Mermaid itself needs a DOM and pulls ~1.5 MB gzip into a plugin bundle that
 * ships as one `ui.js` file, so — same call the layer plugin made server-side —
 * we parse the regular subset directly. Anything outside it parses to `null`
 * and the caller keeps showing the source.
 *
 * Pure: no React, no DOM, so it is unit-testable on its own.
 */

export type FlowDirection = "TB" | "BT" | "LR" | "RL";

export type FlowShape =
  | "process"
  | "rounded"
  | "stadium"
  | "decision"
  | "database"
  | "circle"
  | "subroutine"
  | "hexagon"
  | "note";

export interface FlowNode {
  id: string;
  label: string;
  shape: FlowShape;
  /** Enclosing `subgraph` id, if any. */
  group?: string;
}

export interface FlowEdge {
  from: string;
  to: string;
  label?: string;
  dashed?: boolean;
  /** Arrow points both ways (`<-->`). */
  both?: boolean;
  /** No arrow head (`---`). */
  plain?: boolean;
  /** Cross head (`--x`) or circle head (`--o`). */
  head?: "cross" | "circle";
}

export interface FlowGroup {
  id: string;
  title: string;
  parent?: string;
}

export interface Flowchart {
  kind: "flowchart";
  direction: FlowDirection;
  nodes: FlowNode[];
  edges: FlowEdge[];
  groups: FlowGroup[];
}

export interface SequenceMessage {
  from: string;
  to: string;
  text: string;
  dashed: boolean;
  /** Arrow head kind: filled arrow, open arrow (`->>`), cross (`-x`), async (`-)`). */
  head: "arrow" | "open" | "cross" | "async";
}

export interface SequenceBlock {
  kind: "message" | "note";
  message?: SequenceMessage;
  /** For a note: who it sits on and the text. */
  note?: { over: string[]; text: string; position: "left" | "right" | "over" };
}

export interface SequenceDiagram {
  kind: "sequence";
  participants: Array<{ id: string; label: string }>;
  items: SequenceBlock[];
}

export type MermaidDiagram = Flowchart | SequenceDiagram;

/** Languages a fenced code block can declare for a Mermaid diagram. */
export const MERMAID_FENCES = ["mermaid"] as const;

const stripComments = (src: string) =>
  src
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.replace(/%%.*$/, ""))
    .join("\n");

/** `mermaid` fence body → source (also accepts source that still carries its own fences). */
export function unwrapFence(src: string): string {
  return src
    .replace(/^\s*```(?:mermaid)?\s*\n?/i, "")
    .replace(/\n?```\s*$/i, "")
    .trim();
}

const unquote = (s: string) =>
  s
    .trim()
    .replace(/^"(.*)"$/s, "$1")
    .replace(/^'(.*)'$/s, "$1")
    .replace(/<br\s*\/?>/gi, "\n")
    .trim();

// ---------------------------------------------------------------------------
// flowchart / graph
// ---------------------------------------------------------------------------

const SHAPES: Array<[RegExp, FlowShape]> = [
  [/^\(\[(.*)\]\)$/s, "stadium"],
  [/^\[\((.*)\)\]$/s, "database"],
  [/^\(\((.*)\)\)$/s, "circle"],
  [/^\{\{(.*)\}\}$/s, "hexagon"],
  [/^\[\/(.*)\/\]$/s, "subroutine"],
  [/^\{(.*)\}$/s, "decision"],
  [/^\((.*)\)$/s, "rounded"],
  [/^>(.*)\]$/s, "note"],
  [/^\[(.*)\]$/s, "process"],
];

const ID = "[A-Za-z0-9_][A-Za-z0-9_.-]*";
const NODE_RE = new RegExp(`^(${ID})\\s*((?:\\(\\[|\\[\\(|\\(\\(|\\{\\{|\\[\\/|\\[|\\{|\\(|>).*)?$`, "s");
/** `-->`, `---`, `-.->`, `==>`, `--o`, `--x`, `<-->`, with an optional `|label|`. */
const ARROW_RE = /\s*(<?(?:-->|---|-\.->|-\.-|==>|===|--[ox]|-\.-x|-\.-o))(?:\|([^|]*)\|)?\s*/;
/** `-- label -->` and friends. */
const LABELLED_ARROW_RE = /\s*(<?(?:--|==|-\.))\s+([^->=.]+?)\s+(-->|---|==>|===|\.->)\s*/;
const SKIP_RE = /^(direction|classDef|class|style|linkStyle|click|accTitle|accDescr)\b/i;

function parseNodeToken(tok: string, nodes: Map<string, FlowNode>): string | null {
  const m = NODE_RE.exec(tok.trim());
  if (!m) return null;
  const id = m[1]!;
  const rest = m[2]?.trim();
  if (rest) {
    for (const [re, shape] of SHAPES) {
      const sm = re.exec(rest);
      if (sm) {
        nodes.set(id, { id, label: unquote(sm[1] ?? id), shape });
        return id;
      }
    }
    // Unknown shape: keep the node, show the raw text rather than failing the whole diagram.
    nodes.set(id, { id, label: unquote(rest), shape: "process" });
    return id;
  }
  if (!nodes.has(id)) nodes.set(id, { id, label: id, shape: "process" });
  return id;
}

function parseFlowchart(lines: string[]): Flowchart | null {
  const head = lines[0] ?? "";
  const dirMatch = /^(?:flowchart|graph)\s+(TB|TD|BT|LR|RL)\b/i.exec(head);
  const raw = (dirMatch?.[1] ?? "TB").toUpperCase();
  const direction = (raw === "TD" ? "TB" : raw) as FlowDirection;

  const nodes = new Map<string, FlowNode>();
  const edges: FlowEdge[] = [];
  const groups: FlowGroup[] = [];
  const stack: string[] = [];

  for (const line of lines.slice(1)) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const sg = /^subgraph\s+(.+)$/i.exec(trimmed);
    if (sg) {
      const body = sg[1]!.trim();
      // `subgraph id [Title]` or `subgraph Title`
      const m = /^(\S+)\s*\[(.*)\]$/.exec(body);
      const id = m ? m[1]! : body.replace(/\s+/g, "_");
      groups.push({ id, title: unquote(m ? m[2]! : body), ...(stack.length ? { parent: stack[stack.length - 1] } : {}) });
      stack.push(id);
      continue;
    }
    if (/^end$/i.test(trimmed)) {
      stack.pop();
      continue;
    }
    if (SKIP_RE.test(trimmed)) continue;

    // Split one statement into node tokens and arrows: A --> B -->|x| C
    let rest = trimmed;
    const tokens: string[] = [];
    const arrows: Array<{ label?: string; kind: string }> = [];
    for (;;) {
      const candidates = [ARROW_RE.exec(rest), LABELLED_ARROW_RE.exec(rest)].filter(Boolean) as RegExpExecArray[];
      if (!candidates.length) break;
      const pick = candidates.sort((a, b) => a.index - b.index)[0]!;
      tokens.push(rest.slice(0, pick.index));
      const labelled = pick[3] !== undefined && pick[2] !== undefined;
      arrows.push({ label: pick[2] !== undefined ? unquote(pick[2]) || undefined : undefined, kind: labelled ? pick[3]! : pick[1]! });
      rest = rest.slice(pick.index + pick[0].length);
    }
    tokens.push(rest);

    // `A & B --> C` fan-in / fan-out.
    const sides = tokens.map((t) =>
      t
        .split("&")
        .map((x) => x.trim())
        .filter(Boolean)
        .map((x) => parseNodeToken(x, nodes))
        .filter((x): x is string => x !== null),
    );
    if (sides.flat().length === 0) continue; // an unparseable line is skipped, not fatal
    for (const id of sides.flat()) {
      const node = nodes.get(id)!;
      if (stack.length && !node.group) node.group = stack[stack.length - 1];
    }
    for (let i = 0; i < arrows.length; i++) {
      const arrow = arrows[i]!;
      for (const from of sides[i] ?? [])
        for (const to of sides[i + 1] ?? [])
          edges.push({
            from,
            to,
            ...(arrow.label ? { label: arrow.label } : {}),
            ...(/\./.test(arrow.kind) ? { dashed: true } : {}),
            ...(/^</.test(arrow.kind) ? { both: true } : {}),
            ...(!/[>ox]/.test(arrow.kind) ? { plain: true } : {}),
            ...(/[ox]$/.test(arrow.kind) && !arrow.kind.endsWith("o") ? { head: "cross" as const } : {}),
            ...(arrow.kind.endsWith("o") ? { head: "circle" as const } : {}),
          });
    }
  }
  return { kind: "flowchart", direction, nodes: [...nodes.values()], edges, groups };
}

// ---------------------------------------------------------------------------
// sequenceDiagram
// ---------------------------------------------------------------------------

// The id is lazy: `S-->>U` must read as id `S`, arrow `-->>`, id `U` — not id `S-`.
const SEQ_MESSAGE_RE = /^(\S+?)\s*(-->>|->>|-->|->|--x|-x|--\)|-\))\s*([+-]?)\s*(\S+)\s*:\s*(.*)$/;
const SEQ_PARTICIPANT_RE = /^(participant|actor)\s+(\S+)(?:\s+as\s+(.+))?$/i;

function parseSequence(lines: string[]): SequenceDiagram | null {
  const participants: Array<{ id: string; label: string }> = [];
  const seen = new Set<string>();
  const add = (id: string, label?: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    participants.push({ id, label: unquote(label ?? id) });
  };
  const items: SequenceBlock[] = [];
  let inNote = false;

  for (const line of lines.slice(1)) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const p = SEQ_PARTICIPANT_RE.exec(trimmed);
    if (p) {
      add(p[2]!, p[3]);
      continue;
    }
    const note = /^note\s+(left of|right of|over)\s+([^:]+):\s*(.*)$/i.exec(trimmed);
    if (note) {
      const over = note[2]!.split(",").map((s) => s.trim()).filter(Boolean);
      for (const id of over) add(id);
      items.push({
        kind: "note",
        note: {
          over,
          text: unquote(note[3]!),
          position: note[1]!.toLowerCase().startsWith("left") ? "left" : note[1]!.toLowerCase().startsWith("right") ? "right" : "over",
        },
      });
      continue;
    }
    const msg = SEQ_MESSAGE_RE.exec(trimmed);
    if (msg) {
      const from = msg[1]!;
      const to = msg[4]!;
      const kind = msg[2]!;
      add(from);
      add(to);
      items.push({
        kind: "message",
        message: {
          from,
          to,
          text: unquote(msg[5]!),
          dashed: kind.startsWith("--"),
          head: /x$/.test(kind) ? "cross" : /\)$/.test(kind) ? "async" : kind.endsWith(">>") ? "open" : "arrow",
        },
      });
      continue;
    }
    // Block keywords (loop/alt/opt/else/end/activate/deactivate/autonumber) are structural;
    // the diagram still reads correctly without them, so they are skipped rather than fatal.
    if (/^(loop|alt|else|opt|par|and|critical|option|break|rect|end|activate|deactivate|autonumber|title|link|links|properties)\b/i.test(trimmed)) continue;
    inNote = inNote && !/^end note$/i.test(trimmed);
  }
  if (participants.length === 0) return null;
  return { kind: "sequence", participants, items };
}

// ---------------------------------------------------------------------------

/** Parse Mermaid source. `null` when the type is unsupported or nothing parsed. */
export function parseMermaid(source: string): MermaidDiagram | null {
  const lines = stripComments(unwrapFence(source))
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const head = lines[0]?.toLowerCase() ?? "";
  if (/^(flowchart|graph)\b/.test(head)) return parseFlowchart(lines);
  if (/^sequencediagram\b/.test(head)) return parseSequence(lines);
  return null;
}

