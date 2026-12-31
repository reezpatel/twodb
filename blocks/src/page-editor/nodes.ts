/** Draws the blocks, straight into the page. Things such as pictures get an empty place, which React fills. */
import type { AnyExtension } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import type { EditorView, NodeView, ViewMutationRecord } from "@tiptap/pm/view";
import { Code, Line, PageLink, Thing } from "./schema.ts";
import * as looks from "./looks";
import type { Ground } from "./ground";

const SVG = { check: '<path d="M20 6 9 17l-5-5"/>', chevron: '<path d="m9 18 6-6-6-6"/>' };
function make<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, more: Record<string, string> = {}): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  for (const [name, value] of Object.entries(more)) e.setAttribute(name, value);
  return e;
}
/** A button in the text. The keyboard has shortcuts instead, as Tab moves a block in. */
function button(className: string, name: string, more: Record<string, string> = {}, svg?: string) {
  const b = make("button", className, { type: "button", tabindex: "-1", contenteditable: "false", "aria-label": name, ...more });
  if (svg) b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${svg}</svg>`;
  return b;
}
const put = (e: Element, name: string, value: string | undefined) => {
  if (value === undefined) e.removeAttribute(name);
  else if (e.getAttribute(name) !== value) e.setAttribute(name, value);
};

/** What depends on the blocks around, so it is not known to the node itself. */
export interface Shown {
  depth: number;
  number: number;
  hidden: boolean;
  open: boolean;
  marked: boolean;
}
abstract class BlockView implements NodeView {
  static of = new WeakMap<globalThis.Node, BlockView>();
  readonly dom: HTMLElement;
  contentDOM?: HTMLElement;
  node: Node;
  readonly ground: Ground;
  /** Below the text, for a question about it. */
  private below?: HTMLElement;
  constructor(node: Node, ground: Ground) {
    this.node = node;
    this.ground = ground;
    this.dom = make("div", looks.block);
    BlockView.of.set(this.dom, this);
  }
  get id() {
    return this.node.attrs["id"] as string;
  }
  show(s: Shown) {
    this.dom.style.paddingLeft = s.depth ? `${s.depth * 1.625}rem` : "";
    put(this.dom, "data-hidden", s.hidden ? "" : undefined);
    put(this.dom, "data-marked", s.marked ? "" : undefined);
  }
  note(on: boolean): HTMLElement | undefined {
    if (on && !this.below) {
      this.below = make("div", looks.note, { contenteditable: "false" });
      this.dom.append(this.below);
      this.dom.classList.add("flex-wrap");
    } else if (!on && this.below) {
      this.below.remove();
      this.below = undefined;
      this.dom.classList.remove("flex-wrap");
    }
    return this.below;
  }
  abstract update(node: Node): boolean;
  ignoreMutation(m: ViewMutationRecord) {
    if (m.type === "selection") return !!this.below?.contains(m.target);
    return !this.contentDOM?.contains(m.target) || (m.target === this.contentDOM && m.type === "attributes");
  }
  stopEvent(e: Event) {
    const t = e.target as Element | null;
    return !!t && (!!this.below?.contains(t) || (this.dom.contains(t) && !this.contentDOM?.contains(t) && !!t.closest("button, input, select, textarea, [role=slider], [data-keeps]")));
  }
}
export const viewOf = (dom: globalThis.Node | null) => (dom ? BlockView.of.get(dom) : undefined);
export type { BlockView };

class LineView extends BlockView {
  override contentDOM: HTMLElement;
  private sign?: HTMLElement;
  private kind = "";
  private last?: Shown;
  constructor(node: Node, ground: Ground) {
    super(node, ground);
    this.contentDOM = make("div", "", { "data-text": "" });
    this.dom.append(this.contentDOM);
    this.update(node);
  }
  update(node: Node) {
    if (node.type.name !== "line") return false;
    this.node = node;
    const { kind, level, done, icon, depth } = node.attrs as { kind: string; level: number; done: boolean; icon: string; depth: number };
    if (kind !== this.kind) {
      this.kind = kind;
      this.sign?.remove();
      this.sign = this.makeSign(kind);
      if (this.sign) this.dom.prepend(this.sign);
      this.dom.className = kind === "callout" ? `${looks.block} ${looks.callout}` : looks.block;
      if (this.last) this.show(this.last);
    }
    // Also for a copy of this element that a keyboard has made.
    Object.assign(this.dom.dataset, { line: kind, deep: String(depth) });
    put(this.dom, "data-level", kind === "heading" ? String(level) : undefined);
    put(this.dom, "data-icon", kind === "callout" ? icon : undefined);
    const look = looks.text(kind, level, done);
    if (this.contentDOM.className !== look) this.contentDOM.className = look;
    put(this.contentDOM, "role", kind === "heading" ? "heading" : undefined);
    put(this.contentDOM, "aria-level", kind === "heading" ? String(Math.min(6, level + 2)) : undefined);
    if (kind === "todo") put(this.sign!, "aria-checked", String(done));
    if (kind === "callout") this.sign!.textContent = icon;
    return true;
  }
  private makeSign(kind: string): HTMLElement | undefined {
    const { ground } = this;
    const on = (b: HTMLButtonElement, run: () => void) => {
      b.onmousedown = (e) => e.preventDefault();
      b.onclick = run;
      return b;
    };
    if (kind === "bullet") return make("span", `${looks.sign} ${looks.bullet}`, { contenteditable: "false", "aria-hidden": "true" });
    if (kind === "number") return make("span", `${looks.sign} ${looks.number}`, { contenteditable: "false" });
    if (kind === "todo") return on(button(looks.box, "Done", { role: "checkbox" }, SVG.check), () => ground.canEdit() && ground.change(this.id, { done: !this.node.attrs["done"] }));
    if (kind === "toggle") return on(button(`${looks.sign} ${looks.toggle}`, "Show what is inside", {}, SVG.chevron), () => ground.toggle(this.id));
    if (kind === "callout") {
      const b = button(`${looks.sign} ${looks.icon}`, "Change the icon");
      return on(b, () => ground.canEdit() && ground.ask({ is: "icon", id: this.id, at: b }));
    }
    return undefined;
  }
  override show(s: Shown) {
    this.last = s;
    super.show(s);
    // Around the box of a callout, not inside of it.
    if (this.kind === "callout") (this.dom.style.marginLeft = this.dom.style.paddingLeft), (this.dom.style.paddingLeft = "");
    else this.dom.style.marginLeft = "";
    if (this.kind === "number") {
      const text = `${s.number}.`;
      if (this.sign!.textContent !== text) this.sign!.textContent = text;
    } else if (this.kind === "bullet") put(this.sign!, "data-ring", s.depth % 2 ? "" : undefined);
    else if (this.kind === "toggle") put(this.sign!, "aria-expanded", String(s.open));
  }
}

class CodeView extends BlockView {
  override contentDOM: HTMLElement;
  private language: HTMLButtonElement;
  constructor(node: Node, ground: Ground) {
    super(node, ground);
    const box = make("div", looks.code);
    const pre = make("pre", looks.codeText, { "data-keeps": "" });
    // Long lines are reached with the cursor. Without one, the arrow keys scroll it.
    pre.tabIndex = ground.canEdit() ? -1 : 0;
    this.contentDOM = make("code", "outline-none", { "data-text": "" });
    pre.append(this.contentDOM);
    this.language = button(looks.language, "Language");
    this.language.onmousedown = (e) => e.preventDefault();
    this.language.onclick = () => ground.canEdit() && ground.ask({ is: "language", id: this.id, at: this.language });
    box.append(this.language, pre);
    this.dom.append(box);
    this.update(node);
  }
  update(node: Node) {
    if (node.type.name !== "codeBlock") return false;
    this.node = node;
    const name = this.ground.languageName(node.attrs["language"] as string);
    if (this.language.textContent !== name) {
      this.language.textContent = name;
      this.language.setAttribute("aria-label", `Language: ${name}`);
    }
    return true;
  }
}

class ThingView extends BlockView {
  place?: HTMLElement;
  constructor(node: Node, ground: Ground) {
    super(node, ground);
    this.dom.dataset["thing"] = node.attrs["kind"] as string;
    this.dom.contentEditable = "false";
    if (node.attrs["kind"] === "divider") {
      const line = make("div", looks.divider, { role: "separator" });
      const room = make("div", "min-w-0 flex-1 py-1");
      room.append(line);
      this.dom.append(room);
    } else {
      this.place = make("div", "min-w-0 flex-1");
      this.dom.append(this.place);
      ground.things.add(this);
    }
  }
  update(node: Node) {
    if (node.type.name !== "thing" || node.attrs["kind"] !== this.node.attrs["kind"]) return false;
    const other = node.attrs["content"] !== this.node.attrs["content"] || node.attrs["id"] !== this.id;
    this.node = node;
    if (other && this.place) this.ground.things.changed(this);
    return true;
  }
  destroy() {
    if (this.place) this.ground.things.remove(this);
  }
}
export type { ThingView };

class PageLinkView implements NodeView {
  readonly dom: HTMLAnchorElement;
  private ground: Ground;
  private page = "";
  constructor(node: Node, ground: Ground) {
    this.ground = ground;
    this.dom = make("a", "", { "data-page-link": "", contenteditable: "false", draggable: "false" });
    ground.links.add(this);
    this.update(node);
  }
  update(node: Node) {
    if (node.type.name !== "pageLink") return false;
    this.page = node.attrs["page"] as string;
    this.show();
    return true;
  }
  show() {
    const title = this.ground.titleOf(this.page);
    const text = title === undefined ? "Page that is gone" : title || "Untitled";
    if (this.dom.textContent !== text) this.dom.textContent = text;
    this.dom.dataset["page"] = this.page;
    this.dom.className = title === undefined ? "typ-base-muted rounded-[3px] no-underline!" : "typ-base-strong rounded-[3px]";
    this.dom.href = this.ground.addressOf(this.page);
  }
  ignoreMutation = () => true;
  destroy() {
    this.ground.links.delete(this);
  }
}

/** The nodes of the page with their looks. */
export function drawnNodes(ground: Ground): AnyExtension[] {
  const view = <T extends NodeView>(View: new (n: Node, g: Ground) => T) => ({ addNodeView: () => ({ node }: { node: Node }) => new View(node, ground) });
  return [Line.extend(view(LineView)), Code.extend(view(CodeView)), Thing.extend(view(ThingView)), PageLink.extend(view(PageLinkView))];
}

/** Brings signs, depths and what is hidden up to date. Only touches what is different. */
export function showAll(view: EditorView, of: (i: number, node: Node) => Shown) {
  let dom = view.dom.firstElementChild;
  view.state.doc.forEach((node, _, i) => {
    const v = viewOf(dom);
    v?.show(of(i, node));
    dom = dom?.nextElementSibling ?? null;
  });
}
