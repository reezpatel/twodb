export type Tab = "chat" | "comments" | "changes";

/** What stands after the `?` of a path. */
export type Query = Record<"state" | "dialog" | "tab" | "item" | "panel" | "note", string | null>;
/** The path says all of it: page, state of the data, the open tab, what is chosen, and the dialog. */
export interface ScreenProps extends Query {
  /** Changes some of it. `null` closes or forgets it. */
  go: (change: Partial<Query>) => void;
}

export interface Part {
  key: string;
  name: string;
}
export interface Diagram {
  id: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  svg: string;
  parts: Part[];
  text: string;
  by: string;
}
export interface Board {
  id: string;
  name: string;
  diagrams: number;
  by: string;
  when: string;
  shared?: boolean;
  comments?: number;
  archived?: boolean;
}
export interface Comment {
  id: string;
  by: string;
  when: string;
  text: string;
  /** Of a diagram, and maybe of one of its parts. */
  about?: { diagram: string; part?: string };
  done?: boolean;
  answers?: { by: string; agent?: boolean; when: string; text: string }[];
}
export interface Change {
  id: string;
  by: string;
  agent?: string;
  when: string;
  day: "Today" | "Yesterday" | "Earlier";
  /** Reads on after who did it. */
  did: string;
  what: { diagram: string; title: string; kind: "added" | "changed" | "deleted"; note?: string }[];
  undone?: boolean;
}
