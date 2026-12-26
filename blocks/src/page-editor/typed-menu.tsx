import * as React from "react";
import type { EditorView } from "@tiptap/pm/view";
import { closeHistory } from "@tiptap/pm/history";
import { FilePlus, FileText, Image as ImageIcon, Link as LinkIcon, Paperclip } from "lucide-react";
import { EmojiPicker } from "../emoji-picker";
import { Input } from "../input";
import * as c from "./commands";
import { Floating, Options, type Option } from "./floating";
import { languages, type Ground, type Typed } from "./ground";
import { DIVIDER, KINDS, matches } from "./kinds";
import type { PageLinks } from "./page-editor";
import { selectionIn, startOf } from "./selection";

export interface FoundPage {
  id: string;
  title: string;
  icon?: string;
  /** Where it is. */
  about?: string;
}
/** Something of the app in the menu that `/` opens. */
export interface MoreBlock {
  id: string;
  label: string;
  words: string;
  icon: React.ReactNode;
  /** Gives a block for the place of the cursor, or nothing if the user did not want it after all. */
  make: () => Promise<{ kind: string; content: Record<string, unknown> } | undefined>;
}
interface Pick extends Option {
  run: (view: EditorView, t: Typed) => void;
}
const without = (view: EditorView, t: Typed) => view.dispatch(view.state.tr.delete(t.from, Math.min(t.to, view.state.doc.content.size)));

/** What `/`, `@` and `[[` offer. The keyboard stays in the text. */
export function TypedMenu({ view, ground, keys, links, more = [], onFiles }: { view: EditorView; ground: Ground; keys: React.RefObject<(key: string) => boolean>; links: PageLinks; more?: MoreBlock[]; onFiles?: (files: File[]) => void }) {
  const { typed } = React.useSyncExternalStore(ground.look.subscribe, ground.look.get);
  const id = React.useId();
  const [active, setActive] = React.useState(0);
  const [found, setFound] = React.useState<{ text: string; pages: FoundPage[] }>();
  const files = React.useRef<HTMLInputElement>(null);
  const text = typed?.text ?? "";
  const wanted = typed?.is === "page" ? text.trim() : undefined;
  const { find } = links;
  React.useEffect(() => {
    if (wanted === undefined) return setFound(undefined);
    let live = true;
    void Promise.resolve(find(wanted)).then((pages) => live && setFound({ text: wanted, pages }), () => live && setFound({ text: wanted, pages: [] }));
    return () => void (live = false);
  }, [wanted, find]);
  React.useEffect(() => setActive(0), [text, typed?.is]);

  let options: Pick[] = [];
  if (typed?.is === "block") {
    const kind = (k: (typeof KINDS)[number]): Pick => ({ ...k, group: "Text", run: (v, t) => (without(v, t), c.turnInto(k)(v.state, v.dispatch)) });
    const put = (v: EditorView, block: { kind: string; content: Record<string, unknown> }) => c.putBlocks([{ ...block, id: "", depth: 0 }])(v.state, (tr) => v.dispatch(tr));
    const choose = (images: boolean): Pick["run"] => (v, t) => {
      without(v, t);
      const input = files.current!;
      input.accept = images ? "image/*" : "";
      input.click();
    };
    options = [
      ...KINDS.filter((k) => matches(text, k)).map(kind),
      ...(matches(text, DIVIDER) ? [{ ...DIVIDER, group: "Text", run: (v: EditorView, t: Typed) => (without(v, t), put(v, { kind: "divider", content: {} })) }] : []),
      ...(onFiles ? [
        { id: "image", label: "Picture", words: "image photo", icon: <ImageIcon />, run: choose(true) },
        { id: "file", label: "File", words: "attachment upload document", icon: <Paperclip />, run: choose(false) },
      ].filter((o) => matches(text, o)).map((o) => ({ ...o, group: "More" })) : []),
      ...[{ id: "link", label: "Link to a page", words: "mention", icon: <LinkIcon />, group: "More", run: (v: EditorView, t: Typed) => v.dispatch(v.state.tr.insertText("@", t.from, t.to)) }].filter((o) => matches(text, o)),
      ...more.filter((o) => matches(text, o)).map((o): Pick => ({
        ...o,
        group: "More",
        run: (v, t) => {
          without(v, t);
          const at = v.state.doc.child(v.state.selection.$head.index(0)).attrs["id"] as string;
          void o.make().then((block) => {
            if (!block || v.isDestroyed) return;
            let i = -1;
            v.state.doc.forEach((n, _, n2) => n.attrs["id"] === at && (i = n2));
            if (i >= 0) v.dispatch(c.putAt(v.state.tr, [{ ...block, id: "", depth: 0 }], i));
          });
        },
      })),
    ];
  } else if (typed && found) {
    const put = (v: EditorView, from: number, to: number, page: string) => {
      const { schema } = v.state;
      const after = v.state.doc.textBetween(to, Math.min(to + 1, v.state.doc.resolve(to).end()));
      v.dispatch(closeHistory(v.state.tr.replaceWith(from, to, [schema.nodes["pageLink"]!.create({ page }), ...(/^[\s.,;:!?)]/.test(after) ? [] : [schema.text(" ")])]).scrollIntoView()));
    };
    options = found.pages.map((p): Pick => ({ id: p.id, label: p.title || "Untitled", about: p.about, icon: p.icon ? <span aria-hidden className="text-base leading-none">{p.icon}</span> : <FileText />, run: (v, t) => put(v, t.from, t.to, p.id) }));
    if (links.make && wanted)
      options.push({
        id: "new", label: `New page “${wanted}”`, icon: <FilePlus />,
        run: (v, t) => {
          void links.make!(wanted).then((page) => {
            // The letters may have moved meanwhile. If somebody has changed them, they stay.
            if (v.isDestroyed) return;
            const letters = v.state.doc.textBetween(t.from, Math.min(t.to, v.state.doc.content.size), "\n", "\ufffc");
            if (letters.endsWith(t.text)) put(v, t.from, t.to, page);
          }, () => {});
        },
      });
  }
  const at = Math.min(active, options.length - 1);
  const pick = (i: number) => {
    const o = options[i];
    if (!o || !typed) return;
    ground.set({ typed: undefined });
    o.run(view, typed);
    view.focus();
  };
  React.useLayoutEffect(() => {
    keys.current = (key) => {
      if (key === "Escape") return ground.set({ typed: undefined }), true;
      if (!options.length) return false;
      if (key === "ArrowDown") setActive((at + 1) % options.length);
      else if (key === "ArrowUp") setActive((at + options.length - 1) % options.length);
      else pick(at);
      return true;
    };
  });
  const shown = !!typed && options.length > 0;
  React.useEffect(() => {
    const { dom } = view;
    if (!shown) return;
    dom.setAttribute("aria-controls", id);
    dom.setAttribute("aria-activedescendant", `${id}-${at}`);
    return () => (dom.removeAttribute("aria-controls"), dom.removeAttribute("aria-activedescendant"));
  }, [view, id, shown, at]);
  return (
    <>
      <span role="status" className="sr-only">
        {shown ? `${options.length} ${options.length === 1 ? "choice" : "choices"}. Arrow keys choose, Enter takes one.` : ""}
      </span>
      <input
        ref={files}
        type="file"
        multiple
        hidden
        aria-label="Files"
        onChange={(e) => {
          const all = [...(e.target.files ?? [])];
          e.target.value = "";
          if (all.length) onFiles?.(all);
        }}
      />
      {shown ? (
        <Floating side="below" at={() => (typed.from <= view.state.doc.content.size ? view.coordsAtPos(typed.from) : undefined)}>
          <Options id={id} label={typed.is === "block" ? "Blocks" : "Pages"} options={options} active={at} onActive={setActive} onPick={pick} />
        </Floating>
      ) : null}
    </>
  );
}

/** Closes when somebody clicks or goes elsewhere, and gives the keyboard back to the text. */
function useClosing(open: boolean, close: () => void) {
  const box = React.useRef<HTMLDivElement>(null);
  const now = React.useRef(close);
  now.current = close;
  React.useEffect(() => {
    if (!open) return;
    const out = (e: Event) => box.current && !box.current.contains(e.target as Node) && now.current();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      now.current();
    };
    document.addEventListener("pointerdown", out, true);
    document.addEventListener("keydown", key, true);
    return () => (document.removeEventListener("pointerdown", out, true), document.removeEventListener("keydown", key, true));
  }, [open]);
  return box;
}
export { useClosing };
const beside = (e: HTMLElement) => () => (e.isConnected ? e.getBoundingClientRect() : undefined);

export function PickIcon({ view, ground }: { view: EditorView; ground: Ground }) {
  const { asked } = React.useSyncExternalStore(ground.look.subscribe, ground.look.get);
  const on = asked?.is === "icon" ? asked : undefined;
  const close = () => (ground.ask(undefined), view.focus());
  const box = useClosing(!!on, close);
  if (!on) return null;
  return (
    <Floating side="below" at={beside(on.at)} role="dialog" aria-label="Icon">
      <div ref={box}>
        <EmojiPicker onPick={(icon) => (ground.change(on.id, { icon }), close())} />
      </div>
    </Floating>
  );
}
export function PickLanguage({ view, ground }: { view: EditorView; ground: Ground }) {
  const { asked } = React.useSyncExternalStore(ground.look.subscribe, ground.look.get);
  const on = asked?.is === "language" ? asked : undefined;
  const [text, setText] = React.useState("");
  const [active, setActive] = React.useState(0);
  const id = React.useId();
  React.useEffect(() => (setText(""), setActive(0)), [on]);
  const close = () => {
    ground.ask(undefined);
    if (!on) return;
    let i = -1;
    view.state.doc.forEach((n, _, n2) => n.attrs["id"] === on.id && (i = n2));
    if (i >= 0) view.dispatch(view.state.tr.setSelection(selectionIn(view.state.doc, i, Math.max(0, view.state.selection.$head.pos - startOf(view.state.doc, i) - 1))));
    view.focus();
  };
  const box = useClosing(!!on, close);
  if (!on) return null;
  const options: Option[] = languages.filter((l) => l.label.toLowerCase().includes(text.trim().toLowerCase())).map((l) => ({ id: l.value, label: l.label }));
  const at = Math.min(active, options.length - 1);
  const pick = (i: number) => options[i] && (ground.change(on.id, { language: options[i]!.id }), close());
  return (
    <Floating side="below" at={beside(on.at)} role="dialog" aria-label="Language">
      <div ref={box}>
        <div className="p-2 pb-1">
          <Input
            autoFocus
            type="search"
            role="combobox"
            aria-expanded
            aria-controls={id}
            aria-activedescendant={options.length ? `${id}-${at}` : undefined}
            aria-label="Search a language"
            placeholder="Search"
            value={text}
            onChange={(e) => (setText(e.target.value), setActive(0))}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "ArrowDown") setActive((at + 1) % options.length);
              else if (e.key === "ArrowUp") setActive((at + options.length - 1) % options.length);
              else if (e.key === "Enter") pick(at);
              else return;
              e.preventDefault();
            }}
          />
        </div>
        <Options id={id} label="Languages" options={options} active={at} onActive={setActive} onPick={pick} />
      </div>
    </Floating>
  );
}
