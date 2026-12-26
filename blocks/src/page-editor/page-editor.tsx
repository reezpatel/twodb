import * as React from "react";
import { Editor } from "@tiptap/core";
import { UndoRedo } from "@tiptap/extensions";
import type { EditorView } from "@tiptap/pm/view";
import { createPortal } from "react-dom";
import { cn } from "../utils";
import { useTouch } from "../use-touch";
import { Behavior, openAround } from "./behavior";
import { copy, pasteInto, type ClipboardOptions } from "./clipboard";
import * as c from "./commands";
import { headingsOf, MOST_BLOCKS, type Heading, type PageBlock } from "./content";
import { blocksToDoc, docToBlocks, type Touched } from "./convert";
import { Ground } from "./ground";
import { BlockHandle } from "./handle";
import * as looks from "./looks";
import { Marks } from "./marks-bar";
import { drawnNodes, viewOf } from "./nodes";
import { REMOTE, showBlocks } from "./remote";
import { nodes } from "./schema";
import { indexOf, selectionIn, startOf } from "./selection";
import { PickIcon, PickLanguage, TypedMenu, type FoundPage, type MoreBlock } from "./typed-menu";

/** Where the page comes from and where changes go. It decides what is saved, and shows what others write. */
export interface PageSource {
  blocks(): PageBlock[];
  /** Called when the editor is there. Gives a function for when it goes away. */
  edit(editing: { read(): PageBlock[]; show(blocks: PageBlock[]): void }): () => void;
  /** After each change of the user. `order`: blocks were moved. */
  changed(touched: Touched, order: boolean): void;
}
export interface PageLinks {
  /** The present title, or `undefined` if the page is gone. */
  titleOf: (page: string) => string | undefined;
  addressOf: (page: string) => string;
  /** The page behind an address, if it is one that can be linked to. */
  pageAt: (address: string) => string | undefined;
  find: (text: string) => FoundPage[] | Promise<FoundPage[]>;
  /** Makes a page with this title. Without it, that is not offered. */
  make?: (title: string) => Promise<string>;
  open: (page: string, newTab: boolean) => void;
}
/** What is drawn from outside: pictures, files, pages, databases, .. */
export type DrawThing = (block: PageBlock, how: { canEdit: boolean; change: (content: Record<string, unknown>) => void; remove: () => void }) => React.ReactNode;
export interface PageEditorHandle {
  focus: (at?: "start" | "end") => void;
  /** Scrolls to a block and puts the cursor there. */
  reveal: (id: string) => void;
  /** The same as when they are dropped at the end of the page. */
  addFiles: (files: File[]) => void;
}
export interface PageEditorProps {
  /** Its name for screen readers. */
  label: string;
  /** For another page, give another `key`. */
  page: PageSource;
  links: PageLinks;
  draw: DrawThing;
  /** What to copy belongs to; another place gets no files and other links. */
  origin: { space: string; page: string };
  /** Files that were chosen, dropped or pasted. `put` places blocks for them, also later. */
  onFiles?: (files: File[], put: (blocks: { kind: string; content: Record<string, unknown> }[]) => void) => void;
  /** Below a block, such as a question about it. */
  notes?: ReadonlyMap<string, React.ReactNode>;
  /** More for the menu that `/` opens. */
  more?: MoreBlock[];
  newId: () => string;
  onHeadings?: (headings: Heading[]) => void;
  /** Up from the first line. */
  onLeaveTop?: () => void;
  /** Something that did not work, for the user. */
  onProblem?: (text: string) => void;
  readOnly?: boolean;
  placeholder?: string;
  ref?: React.Ref<PageEditorHandle>;
}

/** From so many blocks on, only those that are seen are drawn. */
const LONG = 300;

/** Writes a page: a flat list of blocks, where every point of a list is one of its own. */
export function PageEditor(props: PageEditorProps) {
  const { label, draw, notes, readOnly, ref } = props;
  const now = React.useRef(props);
  now.current = props;
  const box = React.useRef<HTMLDivElement>(null);
  const list = React.useRef<(key: string) => boolean>(() => false);
  const [there, setThere] = React.useState<{ editor: Editor; ground: Ground; putAfter: (id: string | undefined, blocks: { kind: string; content: Record<string, unknown> }[]) => void }>();
  /** Counts changes, for what is drawn beside the text. */
  const [drawn, setDrawn] = React.useState(0);
  const touch = useTouch();

  React.useLayoutEffect(() => {
    const ground = new Ground();
    const fresh = () => now.current.newId();
    let others = false;
    let heads: ReturnType<typeof setTimeout> | undefined;
    const most = () => now.current.onProblem?.(`A page has at most ${MOST_BLOCKS.toLocaleString("en")} blocks.`);
    const tellHeadings = () => {
      clearTimeout(heads);
      heads = setTimeout(() => now.current.onHeadings?.(headingsOf(docToBlocks(editor.state.doc), (p) => now.current.links.titleOf(p) ?? "")), 250);
    };
    ground.titleOf = (p) => now.current.links.titleOf(p);
    ground.addressOf = (p) => now.current.links.addressOf(p);
    ground.canEdit = () => !now.current.readOnly;
    const files = (all: File[], at?: string) => now.current.onFiles?.(all, (blocks) => putAfter(at ?? cursorBlock(), blocks));
    const cursorBlock = () => editor.state.doc.child(Math.min(editor.state.doc.childCount - 1, editor.state.selection.$head.index(0))).attrs["id"] as string;
    const putAfter = (id: string | undefined, blocks: { kind: string; content: Record<string, unknown> }[]) => {
      if (editor.isDestroyed) return;
      const { state, view } = editor;
      const found = id ? indexOf(state.doc, id) : -1;
      const at = found < 0 ? state.doc.childCount - 1 : found;
      if (state.doc.childCount + blocks.length > MOST_BLOCKS) return most();
      const stay = !view.hasFocus() || state.selection.$head.index(0) !== at;
      const tr = c.putAt(state.tr, blocks.map((b) => ({ ...b, id: fresh(), depth: 0 })), at);
      // Somebody may write somewhere else by now.
      if (stay) tr.setSelection(state.selection.map(tr.doc, tr.mapping));
      view.dispatch(tr);
    };
    const clipboard: ClipboardOptions = {
      names: () => ({ titleOf: (p) => ground.titleOf(p) ?? "", addressOf: (p) => new URL(ground.addressOf(p), location.href).href }),
      origin: () => now.current.origin,
      pageAt: (a) => now.current.links.pageAt(a),
      fresh,
      onFiles: (all) => files(all),
      onLeft: (n) => now.current.onProblem?.(n === 1 ? "One block could not come along: files stay with their page, and databases with their space." : `${n} blocks could not come along: files stay with their page, and databases with their space.`),
      onMost: most,
    };
    const editor = new Editor({
      element: { mount: box.current! },
      extensions: [
        ...nodes.map((n) => drawnNodes(ground).find((d) => d.name === n.name) ?? n),
        UndoRedo,
        Behavior.configure({
          ground,
          fresh,
          isOthers: () => others,
          onChange: (t, order) => (now.current.page.changed(t, order), tellHeadings(), now.current.notes?.size && setDrawn((n) => n + 1)),
          hint: () => now.current.placeholder ?? (touch ? "Write something" : "Write something, or type / for more"),
          onListKey: (key) => list.current(key),
          onLeaveTop: () => now.current.onLeaveTop?.(),
          onOpen: (a, newTab) => {
            const id = a.dataset["page"];
            if (id) now.current.links.open(id, newTab);
            else {
              const here = now.current.links.pageAt(a.href);
              if (here) now.current.links.open(here, newTab);
              else window.open(a.href, "_blank", "noopener,noreferrer");
            }
          },
          onMost: most,
        }),
      ],
      enableInputRules: false,
      enablePasteRules: false,
      injectCSS: false,
      editable: !now.current.readOnly,
      editorProps: {
        attributes: (state) => ({ class: state.doc.childCount > LONG ? `${looks.page} ${looks.long}` : looks.page, role: "textbox", "aria-multiline": "true", "aria-label": now.current.label, spellcheck: "true" }),
        // Keeps the line that is written away from the edges, and from what lies over the page there.
        scrollMargin: { top: 72, bottom: 96, left: 0, right: 0 },
        scrollThreshold: { top: 72, bottom: 96, left: 0, right: 0 },
        handleDOMEvents: {
          copy: (v, e) => copy(v, e, clipboard, false),
          cut: (v, e) => copy(v, e, clipboard, v.editable),
          paste: (v, e) => {
            if (!v.editable) return false;
            e.preventDefault();
            return pasteInto(v, e.clipboardData, clipboard);
          },
          dragstart: (_, e) => (e.preventDefault(), true),
          dragover: (_, e) => (e.dataTransfer?.types.includes("Files") && e.preventDefault(), false),
          drop: (v, e) => {
            const all = [...(e.dataTransfer?.files ?? [])];
            e.preventDefault();
            if (!all.length || !v.editable) return true;
            // The page around it would take them as well.
            e.stopPropagation();
            files(all, blockAt(v, e.clientY)?.id);
            return true;
          },
        },
      },
    });
    const start = blocksToDoc(editor.schema, now.current.page.blocks());
    others = true;
    const first = editor.state.tr.replaceWith(0, editor.state.doc.content.size, start.content);
    editor.view.dispatch(first.setSelection(selectionIn(first.doc, 0)).setMeta("addToHistory", false));
    others = false;
    const leave = now.current.page.edit({
      read: () => docToBlocks(editor.state.doc),
      show: (blocks) => {
        const tr = showBlocks(editor.state, blocks);
        if (!tr) return;
        others = true;
        try {
          editor.view.dispatch(tr);
        } finally {
          others = false;
        }
        tellHeadings();
        setDrawn((n) => n + 1);
      },
    });
    tellHeadings();
    setThere({ editor, ground, putAfter });
    return () => {
      leave();
      clearTimeout(heads);
      setThere(undefined);
      editor.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- for another page there is another `key`
  }, []);

  React.useEffect(() => void there?.editor.setEditable(!readOnly, false), [there, readOnly]);
  React.useEffect(() => there?.editor.view.dom.setAttribute("aria-label", label), [there, label]);
  // Titles may be other ones now.
  React.useEffect(() => there?.ground.links.forEach((l) => l.show()));
  React.useImperativeHandle(ref, () => ({
    focus: (at = "start") => {
      if (!there) return;
      const { state, view } = there.editor;
      view.dispatch(state.tr.setSelection(selectionIn(state.doc, at === "start" ? 0 : state.doc.childCount - 1, at)));
      view.focus();
    },
    addFiles: (files) => {
      const last = there?.editor.state.doc.lastChild?.attrs["id"] as string | undefined;
      if (there && !now.current.readOnly) now.current.onFiles?.(files, (blocks) => there.putAfter(last, blocks));
    },
    reveal: (id) => {
      const view = there?.editor.view;
      const i = view ? indexOf(view.state.doc, id) : -1;
      if (!view || i < 0) return;
      if (openAround(view.state, there!.ground.open, i)) view.dispatch(view.state.tr.setMeta(REMOTE, true));
      view.dispatch(view.state.tr.setSelection(selectionIn(view.state.doc, i)));
      (view.nodeDOM(startOf(view.state.doc, i)) as HTMLElement | null)?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      if (view.editable && !touch) view.dom.focus({ preventScroll: true });
    },
  }), [there, touch]);

  return (
    <div data-slot="page-editor" className={cn("relative min-w-0", readOnly ? "" : "pl-7 sm:pl-13")}>
      <div ref={box} className="min-w-0" />
      {there && !readOnly ? (
        // Pressing below the text goes on with it.
        <div
          aria-hidden
          data-slot="page-end"
          className="min-h-32 cursor-text"
          onMouseDown={(e) => {
            if (e.button) return;
            e.preventDefault();
            const last = there.editor.state.doc.lastChild!;
            if (last.type.name !== "line" || last.content.size) there.putAfter(last.attrs["id"] as string, [{ kind: "text", content: { text: [] } }]);
            const { state, view } = there.editor;
            view.dispatch(state.tr.setSelection(selectionIn(state.doc, state.doc.childCount - 1, "end")));
            view.focus();
          }}
        />
      ) : null}
      {there ? (
        <>
          <Things ground={there.ground} draw={draw} canEdit={!readOnly} view={there.editor.view} />
          {notes?.size ? <Notes view={there.editor.view} notes={notes} drawn={drawn} /> : null}
          {readOnly ? null : (
            <>
              <BlockHandle view={there.editor.view} ground={there.ground} newId={props.newId} box={box} onProblem={props.onProblem} />
              <Marks view={there.editor.view} ground={there.ground} />
              <TypedMenu view={there.editor.view} ground={there.ground} keys={list} links={props.links} more={props.more} onFiles={props.onFiles ? (all) => props.onFiles!(all, (b) => there.putAfter(currentId(there.editor.view), b)) : undefined} />
              <PickIcon view={there.editor.view} ground={there.ground} />
              <PickLanguage view={there.editor.view} ground={there.ground} />
            </>
          )}
        </>
      ) : null}
    </div>
  );
}
const currentId = (view: EditorView) => view.state.doc.maybeChild(view.state.selection.$head.index(0))?.attrs["id"] as string | undefined;

/** The block at this height. */
export function blockAt(view: EditorView, y: number): { index: number; id: string; dom: HTMLElement } | undefined {
  const all = view.dom.children;
  let [low, high] = [0, all.length - 1];
  // They are below each other; hidden ones have no height.
  while (low < high) {
    let mid = (low + high) >> 1;
    let r = all[mid]!.getBoundingClientRect();
    const from = mid;
    while (!r.height && mid < high) r = all[++mid]!.getBoundingClientRect();
    if (!r.height) high = Math.max(low, from - 1);
    else if (y > r.bottom) low = mid + 1;
    else high = from;
  }
  let i = Math.min(low, all.length - 1);
  while (i > 0 && !all[i]!.getBoundingClientRect().height) i--;
  const dom = all[i] as HTMLElement | undefined;
  const id = dom && viewOf(dom)?.id;
  return id ? { index: i, id, dom } : undefined;
}

function Things({ ground, draw, canEdit, view }: { ground: Ground; draw: DrawThing; canEdit: boolean; view: EditorView }) {
  const all = React.useSyncExternalStore(ground.things.subscribe, ground.things.get);
  return all.map((t) => {
    const { id, depth, kind, content } = t.node.attrs as PageBlock;
    const change = (next: Record<string, unknown>) => ground.change(id, { content: next });
    const remove = () => {
      const i = indexOf(view.state.doc, id);
      if (i >= 0) view.dispatch(view.state.tr.delete(startOf(view.state.doc, i), startOf(view.state.doc, i + 1)));
    };
    return createPortal(<React.Fragment key={id}>{draw({ id, depth, kind, content }, { canEdit, change, remove })}</React.Fragment>, t.place!, id);
  });
}

function Notes({ view, notes, drawn }: { view: EditorView; notes: ReadonlyMap<string, React.ReactNode>; drawn: number }) {
  const [places, setPlaces] = React.useState<[string, HTMLElement][]>([]);
  React.useLayoutEffect(() => {
    const next: [string, HTMLElement][] = [];
    for (const dom of view.dom.children) {
      const v = viewOf(dom);
      const place = v?.note(notes.has(v.id));
      if (place) next.push([v!.id, place]);
    }
    setPlaces((old) => (old.length === next.length && old.every(([id, e], i) => next[i]![0] === id && next[i]![1] === e) ? old : next));
  }, [view, notes, drawn]);
  React.useEffect(() => () => [...view.dom.children].forEach((dom) => viewOf(dom)?.note(false)), [view]);
  return places.map(([id, place]) => (notes.has(id) ? createPortal(notes.get(id), place, id) : null));
}
