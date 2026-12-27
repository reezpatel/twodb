/** The part with CodeMirror. Only loaded when a page has a code field. */
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionContext } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { bracketMatching, HighlightStyle, indentOnInput, indentUnit, StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { Annotation, Compartment, EditorState, type Extension } from "@codemirror/state";
import { Decoration, drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, MatchDecorator, placeholder, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { fitting, wordAt, type ExpressionSuggestion } from "./expression";

export type CodeLanguage = "javascript" | "json" | "shell" | "plain";
export interface CodeOptions {
  language: CodeLanguage;
  readOnly: boolean;
  placeholder?: string;
  /** For the text itself, such as `aria-label`. */
  attributes: Record<string, string>;
  suggestions: readonly ExpressionSuggestion[];
}
export interface CodeCalls {
  change: (text: string) => void;
  save: () => boolean;
}

const languages: Record<CodeLanguage, () => Extension> = { javascript: () => javascript(), json: () => json(), shell: () => StreamLanguage.define(shell), plain: () => [] };
const colors = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.controlKeyword], color: "var(--ion-deep)", fontWeight: "500" },
  { tag: [t.string, t.special(t.string), t.regexp], color: "var(--success)" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "var(--warning)" },
  { tag: [t.comment, t.meta], color: "var(--ink-muted)", fontStyle: "italic" },
  { tag: [t.propertyName, t.definition(t.variableName), t.function(t.variableName)], color: "var(--ink)", fontWeight: "500" },
  { tag: t.invalid, color: "var(--destructive)" },
]);
const look = EditorView.theme({
  "&": { height: "100%", fontSize: "12px", color: "var(--ink)", backgroundColor: "transparent" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "20px", letterSpacing: "0", overflow: "auto" },
  ".cm-content": { padding: "8px 0", caretColor: "var(--ink)" },
  ".cm-line": { padding: "0 12px 0 8px" },
  ".cm-gutters": { backgroundColor: "transparent", color: "var(--ink-muted)", border: "none", paddingLeft: "4px" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "transparent" },
  "&.cm-focused .cm-activeLine, &.cm-focused .cm-activeLineGutter": { backgroundColor: "color-mix(in oklab, var(--ink) 5%, transparent)" },
  ".cm-cursor": { borderLeftColor: "var(--ink)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "color-mix(in oklab, var(--ion-deep) 28%, transparent)" },
  "&.cm-focused .cm-matchingBracket": { backgroundColor: "color-mix(in oklab, var(--ion-deep) 25%, transparent)" },
  ".cm-placeholder": { color: "var(--ink-muted)" },
  ".cm-expression, .cm-expression *": { color: "var(--ion-deep)" },
  ".cm-expression": { backgroundColor: "var(--elevation-5)", borderRadius: "3px" },
  ".cm-tooltip": { backgroundColor: "var(--popover)", color: "var(--ink)", border: "1px solid var(--outline)", borderRadius: "10px", overflow: "hidden", boxShadow: "0 10px 25px rgb(0 0 0 / 0.2)", zIndex: "60" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": { fontFamily: "var(--font-mono)", padding: "4px", maxWidth: "min(32rem, calc(100vw - 1rem))" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": { padding: "3px 8px", borderRadius: "6px" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "color-mix(in oklab, var(--ink) 10%, transparent)", color: "var(--ink)" },
  ".cm-completionDetail": { color: "var(--ink-muted)", fontStyle: "normal" },
});

const marks = new MatchDecorator({ regexp: /\{\{.*?\}\}/g, decoration: Decoration.mark({ class: "cm-expression" }) });
const expressions = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = marks.createDeco(view);
    }
    update(u: ViewUpdate) {
      this.decorations = marks.updateDeco(u, this.decorations);
    }
  },
  { decorations: (v) => v.decorations },
);
const fromOutside = Annotation.define<boolean>();

export function openEditor(parent: HTMLElement, text: string, first: CodeOptions, calls: CodeCalls) {
  let now = first;
  const suggest = (c: CompletionContext) => {
    const line = c.state.doc.lineAt(c.pos);
    const word = wordAt(line.text, c.pos - line.from);
    if (!word || !now.suggestions.length) return null;
    const options = fitting(now.suggestions, word.text).map((s) => ({ label: s.path, detail: s.sample ?? s.kind }));
    return { from: line.from + word.from, to: line.from + word.to, options, filter: false };
  };
  const changing = new Compartment();
  const parts = (o: CodeOptions): Extension => [
    languages[o.language](),
    // In JavaScript `{{` is something else.
    o.language === "json" || o.language === "plain" ? [expressions, autocompletion({ override: [suggest], icons: false })] : autocompletion({ icons: false }),
    o.readOnly ? EditorState.readOnly.of(true) : [highlightActiveLine(), highlightActiveLineGutter()],
    o.placeholder ? placeholder(o.placeholder) : [],
    EditorView.contentAttributes.of(o.attributes),
  ];
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: text,
      extensions: [
        keymap.of([{ key: "Mod-s", run: () => calls.save() }, ...closeBracketsKeymap, ...completionKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
        lineNumbers(), history(), drawSelection(), indentOnInput(), bracketMatching(), closeBrackets(), indentUnit.of("  "),
        EditorView.lineWrapping, syntaxHighlighting(colors), look, changing.of(parts(first)),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && !u.transactions.some((x) => x.annotation(fromOutside))) calls.change(u.state.doc.toString());
        }),
      ],
    }),
  });
  return {
    view,
    setText(next: string) {
      const old = view.state.doc.toString();
      if (next === old) return;
      // Only the part that differs, so that the cursor stays.
      let [from, end] = [0, 0];
      while (from < old.length && from < next.length && old[from] === next[from]) from++;
      while (end < old.length - from && end < next.length - from && old[old.length - 1 - end] === next[next.length - 1 - end]) end++;
      view.dispatch({ changes: { from, to: old.length - end, insert: next.slice(from, next.length - end) }, annotations: fromOutside.of(true) });
    },
    setOptions(next: CodeOptions) {
      const same = JSON.stringify({ ...next, suggestions: 0 }) === JSON.stringify({ ...now, suggestions: 0 });
      now = next;
      if (!same) view.dispatch({ effects: changing.reconfigure(parts(next)) });
    },
  };
}
export type Editor = ReturnType<typeof openEditor>;
