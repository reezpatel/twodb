import { Code, Heading1, Heading2, Heading3, Lightbulb, List, ListChecks, ListOrdered, ListTree, Minus, Quote, Type } from "lucide-react";
import type * as React from "react";
import type { Kind } from "./commands.ts";

export interface ShownKind extends Kind {
  id: string;
  label: string;
  /** Also found by these. */
  words: string;
  icon: React.ReactNode;
  keys?: string;
}
export const KINDS: ShownKind[] = [
  { id: "text", kind: "text", label: "Text", words: "paragraph plain", icon: <Type /> },
  { id: "h1", kind: "heading", level: 1, label: "Heading 1", words: "h1 title large", icon: <Heading1 />, keys: "#" },
  { id: "h2", kind: "heading", level: 2, label: "Heading 2", words: "h2 title medium", icon: <Heading2 />, keys: "##" },
  { id: "h3", kind: "heading", level: 3, label: "Heading 3", words: "h3 title small", icon: <Heading3 />, keys: "###" },
  { id: "h4", kind: "heading", level: 4, label: "Heading 4", words: "h4 h5 h6 compact", icon: <Heading3 />, keys: "####" },
  { id: "bullet", kind: "bullet", label: "List", words: "bullet points", icon: <List />, keys: "-" },
  { id: "number", kind: "number", label: "Numbered list", words: "ordered", icon: <ListOrdered />, keys: "1." },
  { id: "todo", kind: "todo", label: "To-do", words: "todo task check box", icon: <ListChecks />, keys: "[]" },
  { id: "toggle", kind: "toggle", label: "Toggle", words: "fold details hide", icon: <ListTree />, keys: ">>" },
  { id: "quote", kind: "quote", label: "Quote", words: "citation", icon: <Quote />, keys: ">" },
  { id: "callout", kind: "callout", label: "Callout", words: "note box info", icon: <Lightbulb /> },
  { id: "code", kind: "code", label: "Code", words: "program source", icon: <Code />, keys: "```" },
];
export const DIVIDER = { id: "divider", label: "Divider", words: "line rule", icon: <Minus />, keys: "---" };
export const matches = (typed: string, { label, words }: { label: string; words: string }) => {
  const all = `${label} ${words}`.toLowerCase().split(/[\s-]+/);
  return typed.toLowerCase().split(/\s+/).filter(Boolean).every((t) => all.some((w) => w.startsWith(t)) || label.toLowerCase().includes(t));
};
