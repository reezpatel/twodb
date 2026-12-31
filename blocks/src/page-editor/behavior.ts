/** Keys, the mouse, and what is shown around the text. */
import { Extension } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { Plugin, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import * as c from "./commands.ts";
import { orderChanged, touchedBetween, type Touched } from "./convert.ts";
import type { Ground, Typed } from "./ground";
import { showAll } from "./nodes";
import { BlocksSelection, chosen, depthsOf, indexOf, selectionIn, startOf } from "./selection.ts";

export interface BehaviorOptions {
  ground: Ground;
  fresh: () => string;
  /** Changes of the user, not those of others. */
  onChange: (t: Touched, order: boolean) => void;
  isOthers: () => boolean;
  hint: () => string;
  /** The keyboard is for the list that is open. Gives true if it took the key. */
  onListKey: (key: string) => boolean;
  onLeaveTop: () => void;
  onOpen: (link: HTMLAnchorElement, newTab: boolean) => void;
  onMost: () => void;
}
const isMac = typeof navigator !== "undefined" && /Mac|iP(hone|ad|od)/.test(navigator.platform);
const MARKS: Record<string, string> = { b: "bold", i: "italic", u: "underline", e: "code" };

/** Which blocks a closed toggle hides. */
export function hiddenBy(state: EditorState, open: Set<string>): Uint8Array {
  const depths = depthsOf(state.doc);
  const out = new Uint8Array(depths.length);
  let under = Infinity;
  state.doc.forEach((n, _, i) => {
    if (depths[i]! > under) return void (out[i] = 1);
    under = n.attrs["kind"] === "toggle" && !open.has(n.attrs["id"] as string) ? depths[i]! : Infinity;
  });
  return out;
}
/** Opens the toggles around a block. Gives true if one was closed. */
export function openAround(state: EditorState, open: Set<string>, index: number): boolean {
  const depths = depthsOf(state.doc);
  let any = false;
  for (let i = index - 1, d = depths[index]!; i >= 0 && d; i--) {
    if (depths[i]! >= d) continue;
    d = depths[i]!;
    const { id, kind } = state.doc.child(i).attrs;
    if (kind === "toggle" && !open.has(id as string)) any = !!open.add(id as string);
  }
  return any;
}

export const toggleMark = (name: string): c.Run => (state, dispatch) => {
  const mark = state.schema.marks[name]!;
  const { selection: s } = state;
  if (s instanceof BlocksSelection) return false;
  if (dispatch) {
    const has = s.empty ? !!mark.isInSet(state.storedMarks ?? s.$from.marks()) : everywhere(state, name);
    const tr = state.tr;
    if (s.empty) dispatch(has ? tr.removeStoredMark(mark) : tr.addStoredMark(mark.create()));
    else dispatch(has ? tr.removeMark(s.from, s.to, mark) : tr.addMark(s.from, s.to, mark.create()));
  }
  return true;
};
/** Whether all of the marked text has it. */
export function everywhere(state: EditorState, name: string): boolean {
  const { from, to, empty, $from } = state.selection;
  if (empty) return $from.depth > 0 && (state.storedMarks ?? $from.marks()).some((m) => m.type.name === name);
  let [all, any] = [true, false];
  state.doc.nodesBetween(from, to, (n) => {
    if (n.isText && n.type.spec.group === "inline") (any = true), (all &&= n.marks.some((m) => m.type.name === name));
  });
  return any && all;
}

/** What `/`, `@` or `[[` before the cursor have begun. */
function typedAt(state: EditorState): Typed | undefined {
  const { selection: s } = state;
  if (!(s instanceof TextSelection) || !s.empty || s.$head.parent.type.name !== "line") return;
  const before = s.$head.parent.textBetween(Math.max(0, s.$head.parentOffset - 60), s.$head.parentOffset, "\n", "\ufffc");
  const block = before.match(/(?:^|[\s\ufffc])(\/([\p{L}\p{N}][\p{L}\p{N} -]{0,20})?)$/u);
  const page = before.match(/(?:^|[\s(\ufffc])(@([^\n@\ufffc]{0,40}))$/) ?? before.match(/(\[\[([^\]\n\ufffc]{0,40}))$/);
  const m = block ?? page;
  if (!m) return;
  return { is: block ? "block" : "page", from: s.head - m[1]!.length, to: s.head, text: m[2] ?? "" };
}

/** What a key does, or false. Never called while a word is being composed. */
function onKey(view: EditorView, e: KeyboardEvent, o: BehaviorOptions): boolean {
  const { state } = view;
  const { ground } = o;
  const { selection: s, doc } = state;
  const run = (command: c.Run) => command(state, view.dispatch);
  const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
  const { key } = e;
  if (ground.look.now.typed && plain && !e.shiftKey && ["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(key) && o.onListKey(key)) return true;
  const full = (command: c.Run) => run(command) || (doc.childCount >= 5000 && o.onMost(), true);

  if (key === "Enter") {
    if (mod) {
      const [i] = chosen(state);
      const { kind, id } = doc.child(i).attrs;
      if (kind === "toggle") ground.toggle(id as string);
      else run(c.tick);
      return true;
    }
    if (e.altKey) {
      const a = linkAt(view);
      if (a) o.onOpen(a, false);
      return true;
    }
    if (e.shiftKey) return run(c.lineBreak);
    return run(c.fence) || (run(c.enter((id) => !ground.open.has(id))), doc.childCount >= 5000 && o.onMost(), true);
  }
  if (key === "Backspace" && plain && !e.shiftKey) return run(c.back);
  if (key === "Delete" && plain && !e.shiftKey) return run(c.forward);
  if (key === "Tab" && plain) {
    if (s.$from.depth && s.$from.parent.type.name === "codeBlock" && s.$from.sameParent(s.$to)) {
      if (e.shiftKey) {
        const start = s.$from.start();
        const text = s.$from.parent.textContent.slice(0, s.$from.parentOffset);
        const line = start + text.lastIndexOf("\n") + 1;
        const spaces = s.$from.parent.textContent.slice(line - start).match(/^ {1,2}|^\t/)?.[0].length;
        if (spaces) view.dispatch(state.tr.delete(line, line + spaces));
      } else view.dispatch(state.tr.insertText("  "));
      return true;
    }
    run(e.shiftKey ? c.lessDeep : c.deeper);
    return true;
  }
  if ((mod || e.altKey) && e.shiftKey && (key === "ArrowUp" || key === "ArrowDown")) return run(key === "ArrowUp" ? c.moveUp : c.moveDown), true;
  if (key === "Escape") {
    if (!plain || s instanceof BlocksSelection) return false;
    const [a, b] = chosen(state);
    view.dispatch(state.tr.setSelection(BlocksSelection.create(doc, a, b)));
    return true;
  }
  if (s instanceof BlocksSelection) return onBlocks(view, e, s, o, mod);
  if (plain && !e.shiftKey && (key === "ArrowUp" || key === "ArrowDown") && s.empty) {
    const down = key === "ArrowDown";
    if (!view.endOfTextblock(down ? "down" : "up")) return false;
    const hidden = hiddenBy(state, ground.open);
    let next = s.$head.index(0) + (down ? 1 : -1);
    while (next >= 0 && next < doc.childCount && hidden[next]) next += down ? 1 : -1;
    if (next < 0) return o.onLeaveTop(), true;
    const node = doc.maybeChild(next);
    if (!node || node.isTextblock) return false;
    view.dispatch(state.tr.setSelection(BlocksSelection.create(doc, next)).scrollIntoView());
    return true;
  }
  if (!mod) return false;
  const k = key.toLowerCase();
  if (!e.shiftKey && !e.altKey && MARKS[k]) return run(toggleMark(MARKS[k])), true;
  if (e.shiftKey && !e.altKey && (k === "s" || k === "x")) return run(toggleMark("strike")), true;
  if (k === "k" && !e.shiftKey && (!s.empty || everywhere(state, "link"))) return ground.ask({ is: "link" }), true;
  if (k === "d" && !e.shiftKey) return full(c.copyBlocks(o.fresh));
  if (k === "/" || k === ".") return openMenu(view, ground), true;
  if (e.altKey && /^[0-8]$/.test(e.code.replace("Digit", ""))) {
    const kinds: c.Kind[] = [{ kind: "text" }, { kind: "heading", level: 1 }, { kind: "heading", level: 2 }, { kind: "heading", level: 3 }, { kind: "heading", level: 4 }, { kind: "todo" }, { kind: "bullet" }, { kind: "number" }, { kind: "toggle" }, { kind: "code" }];
    return run(c.turnInto(kinds[Number(e.code.slice(-1))]!, (p) => ground.titleOf(p) ?? "")), true;
  }
  return false;
}
/** Keys while whole blocks are marked. */
function onBlocks(view: EditorView, e: KeyboardEvent, s: BlocksSelection, o: BehaviorOptions, mod: boolean): boolean {
  const { state } = view;
  const { doc } = state;
  const k = e.key.toLowerCase();
  if (mod && k === "a") return view.dispatch(state.tr.setSelection(BlocksSelection.create(doc, 0, doc.childCount - 1))), true;
  if (mod && k === "d") return c.copyBlocks(o.fresh)(state, view.dispatch) || (o.onMost(), true);
  if (mod && (k === "/" || k === ".")) return openMenu(view, o.ground), true;
  if (mod || e.altKey || e.ctrlKey || e.metaKey) return false;
  if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    const by = e.key === "ArrowUp" ? -1 : 1;
    const hidden = hiddenBy(state, o.ground.open);
    let next = s.headIndex + by;
    while (next >= 0 && next < doc.childCount && hidden[next]) next += by;
    if (next < 0 || next >= doc.childCount) return next < 0 && !e.shiftKey && !doc.child(0).isTextblock && o.onLeaveTop(), true;
    const into = !e.shiftKey && !doc.child(s.headIndex).isTextblock && doc.child(next).isTextblock;
    view.dispatch(state.tr.setSelection(into ? selectionIn(doc, next, by < 0 ? "end" : "start") : BlocksSelection.create(doc, e.shiftKey ? s.anchorIndex : next, next)).scrollIntoView());
    return true;
  }
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") return c.enter()(state, view.dispatch);
  // Letters would take the place of the blocks.
  return e.key.length === 1;
}
export function openMenu(view: EditorView, ground: Ground) {
  const [i] = chosen(view.state);
  const dom = view.nodeDOM(startOf(view.state.doc, i)) as HTMLElement | null;
  if (dom) ground.ask({ is: "menu", id: view.state.doc.child(i).attrs["id"] as string, at: dom });
}
/** The link that the cursor is in, or right after. */
function linkAt(view: EditorView): HTMLAnchorElement | undefined {
  const { $head } = view.state.selection;
  if (!$head.depth) return;
  const beside = $head.nodeBefore?.type.name === "pageLink" ? view.nodeDOM($head.pos - 1) : view.domAtPos($head.pos).node;
  return ((beside instanceof Element ? beside : beside?.parentElement)?.closest("a[href]") as HTMLAnchorElement | null) ?? undefined;
}

/** After a sign that may end some Markdown. The change can be undone alone. */
function afterTyping(view: EditorView) {
  const tr = c.typedMarkdown(view.state);
  if (tr) view.dispatch(closeHistory(tr));
}
const ENDS = /[ *_~`-]$/;

export const Behavior = Extension.create<BehaviorOptions>({
  name: "behavior",
  priority: 1000,
  addProseMirrorPlugins() {
    const o = this.options;
    const { ground } = o;
    let shut = -1;
    const look = (view: EditorView, before: EditorState | undefined) => {
      const { state } = view;
      const docChanged = before?.doc !== state.doc;
      let typed = ground.look.now.typed;
      if (docChanged || before?.selection !== state.selection) {
        const now = view.editable ? typedAt(state) : undefined;
        if (!now) shut = -1;
        // It only opens by typing, not by walking through the text.
        typed = !now || now.from === shut || (!typed && (!docChanged || o.isOthers() || !before || !hasGrown(before, state))) ? undefined : now;
        if (typed && ground.look.now.typed && JSON.stringify(typed) === JSON.stringify(ground.look.now.typed)) typed = ground.look.now.typed;
      }
      ground.set({ typed, marked: state.selection instanceof TextSelection && !state.selection.empty && hasLetters(state) });
    };
    let marked = "";
    const show = (view: EditorView, before?: EditorState) => {
      const { state } = view;
      const { doc, selection: s } = state;
      const range = s instanceof BlocksSelection ? `${s.first} ${s.last}` : "";
      if (before && before.doc === doc && range === marked && !again) return;
      if (before && before.doc !== doc && range === marked && !again && sameShape(before, state)) return;
      again = false;
      marked = range;
      const depths = depthsOf(doc);
      const hidden = hiddenBy(state, ground.open);
      const count: number[] = [];
      showAll(view, (i, n) => {
        const d = depths[i]!;
        count.length = d + 1;
        count[d] = n.attrs["kind"] === "number" ? (count[d] ?? 0) + 1 : 0;
        return { depth: d, number: count[d]!, hidden: !!hidden[i], open: ground.open.has(n.attrs["id"] as string), marked: s instanceof BlocksSelection && i >= s.first && i <= s.last };
      });
    };
    let again = false;
    /** Shows in an empty line what can be done there. */
    let hinted: Element | null = null;
    const hint = (view: EditorView) => {
      const { selection: s, doc } = view.state;
      const only = doc.childCount === 1 ? 0 : s instanceof TextSelection && s.empty && view.hasFocus() ? s.$head.index(0) : -1;
      const node = only < 0 ? undefined : doc.child(only);
      const e = node?.type.name === "line" && !node.content.size && !view.composing && view.editable ? (view.nodeDOM(startOf(doc, only)) as HTMLElement | null)?.querySelector("[data-text]") : null;
      if (hinted && hinted !== e) hinted.removeAttribute("data-hint");
      const kind = node?.attrs["kind"] as string;
      e?.setAttribute("data-hint", kind === "text" ? o.hint() : { heading: `Heading ${node!.attrs["level"]}`, todo: "To-do", bullet: "List", number: "List", toggle: "Toggle", quote: "Quote", callout: "Callout" }[kind] ?? "");
      hinted = e ?? null;
    };
    return [
      new Plugin({
        appendTransaction: (trs, before, state) => (trs.some((t) => t.docChanged) ? c.withIds(before.doc, state, o.fresh) : undefined),
        view: (view) => {
          const refresh = (open?: number) => {
            if (open !== undefined) openAround(view.state, ground.open, open);
            again = true;
            show(view);
          };
          ground.toggle = (id) => {
            if (ground.open.has(id)) {
              ground.open.delete(id);
              const i = indexOf(view.state.doc, id);
              const [a, b] = chosen(view.state);
              const hidden = hiddenBy(view.state, ground.open);
              // The cursor cannot stay in what is hidden.
              if (i >= 0 && (hidden[a] || hidden[b])) view.dispatch(view.state.tr.setSelection(selectionIn(view.state.doc, i, "end")));
            } else ground.open.add(id);
            refresh();
          };
          ground.change = (id, attrs) => c.change(indexOf(view.state.doc, id), attrs)(view.state, view.dispatch);
          show(view);
          hint(view);
          return {
            update(v, before) {
              const { state } = v;
              if (before.doc !== state.doc) {
                // One that was made here is open.
                if (!o.isOthers() && before.doc.childCount) {
                  const t = touchedBetween(before.doc, state.doc);
                  for (const id of [...t.added, ...t.edited]) {
                    const i = indexOf(state.doc, id);
                    const was = indexOf(before.doc, id);
                    if (state.doc.child(i).attrs["kind"] === "toggle" && (was < 0 || before.doc.child(was).attrs["kind"] !== "toggle")) ground.open.add(id);
                  }
                }
              }
              if (before.selection !== state.selection || before.doc !== state.doc) {
                const [a, b] = chosen(state);
                const hidden = hiddenBy(state, ground.open);
                for (const i of [a, b]) if (hidden[i] && !(state.selection instanceof BlocksSelection && a !== b)) again = openAround(state, ground.open, i) || again;
              }
              show(v, before);
              hint(v);
              look(v, before);
              if (before.doc !== state.doc && !o.isOthers()) {
                const t = touchedBetween(before.doc, state.doc);
                const order = orderChanged(before.doc, state.doc);
                if (order || t.added.length || t.edited.length || t.deleted.length) o.onChange(t, order);
              }
            },
          };
        },
        props: {
          handleKeyDown: (view, e) => {
            if (e.isComposing || view.composing || e.keyCode === 229) return false;
            if (e.key === "Escape" && ground.look.now.typed) shut = ground.look.now.typed.from;
            return onKey(view, e, o);
          },
          handleTextInput: (view, from, to, text) => {
            if (view.state.selection instanceof BlocksSelection) return true;
            if (view.composing || !ENDS.test(text)) return false;
            view.dispatch(view.state.tr.insertText(text, from, to).scrollIntoView());
            afterTyping(view);
            return true;
          },
          handleDOMEvents: {
            // Keyboards of phones do not name their keys, but say what they are about to do. Left to the browser, it would
            // take the block apart by itself, and text could get lost.
            beforeinput: (view, e) => {
              if (view.composing || e.isComposing || !e.cancelable || !view.editable) return false;
              const command: c.Run | undefined =
                e.inputType === "insertParagraph" ? (st, d) => c.fence(st, d) || c.enter((id) => !ground.open.has(id))(st, d) || true
                : e.inputType === "insertLineBreak" ? c.lineBreak
                : /^delete.*Backward$/.test(e.inputType) ? c.back
                : /^delete.*Forward$/.test(e.inputType) ? c.forward
                : undefined;
              if (!command) return false;
              if (e.inputType === "insertParagraph" && ground.look.now.typed && o.onListKey("Enter")) return e.preventDefault(), true;
              // What was typed right before is not in the document yet.
              (view as unknown as { domObserver: { flush(): void } }).domObserver.flush();
              if (!command(view.state, view.dispatch)) return false;
              e.preventDefault();
              return true;
            },
            compositionend: (view) => {
              // The document only knows the word a moment later.
              setTimeout(() => {
                if (view.isDestroyed || view.composing) return;
                const { $head, empty } = view.state.selection;
                if (empty && $head.depth && ENDS.test($head.parent.textBetween(0, $head.parentOffset, "\n", "\ufffc"))) afterTyping(view);
                hint(view);
              }, 20);
              return false;
            },
            focus: (view) => (ground.set({ focused: true }), queueMicrotask(() => view.isDestroyed || hint(view)), false),
            blur: (view) => (ground.set({ focused: false, typed: undefined }), queueMicrotask(() => view.isDestroyed || hint(view)), false),
            click: (view, e) => {
              const a = (e.target as Element).closest?.("a[href]") as HTMLAnchorElement | null;
              if (!a || e.button) return false;
              e.preventDefault();
              // The press has marked a link to a page, which is not the same as text that somebody marked.
              const { selection: s } = view.state;
              if (s.empty || !(s instanceof TextSelection)) o.onOpen(a, e.ctrlKey || e.metaKey || e.shiftKey);
              return true;
            },
            auxclick: (_view, e) => {
              const a = (e.target as Element).closest?.("a[href]") as HTMLAnchorElement | null;
              if (!a || e.button !== 1) return false;
              e.preventDefault();
              return o.onOpen(a, true), true;
            },
            mousedown: (view, e) => {
              const thing = (e.target as Element).closest?.("[data-thing]") as HTMLElement | null;
              if (!thing || e.button || (e.target as Element).closest("button, a, input, textarea, [data-keeps]")) return false;
              const i = view.state.doc.resolve(view.posAtDOM(thing, 0)).index(0);
              view.dispatch(view.state.tr.setSelection(BlocksSelection.create(view.state.doc, e.shiftKey ? chosen(view.state)[0] : i, i)));
              view.focus();
              e.preventDefault();
              return true;
            },
          },
        },
      }),
    ];
  },
});
/** Letters were put in before the cursor. */
function hasGrown(before: EditorState, now: EditorState) {
  return now.doc.content.size > before.doc.content.size && now.doc.childCount === before.doc.childCount;
}
function hasLetters(state: EditorState): boolean {
  let any = false;
  const { from, to } = state.selection;
  if (to - from > 100_000) return true;
  state.doc.nodesBetween(from, to, (n, _, parent) => ((any ||= n.isInline && parent?.type.name === "line"), !any));
  return any;
}
/** Only letters are different, so no number and no depth is. */
function sameShape({ doc: a }: EditorState, { doc: b }: EditorState): boolean {
  if (a.childCount !== b.childCount) return false;
  for (let i = 0; i < a.childCount; i++) {
    const [x, y] = [a.child(i), b.child(i)];
    if (x !== y && !x.sameMarkup(y)) return false;
  }
  return true;
}
export type { Transaction };
