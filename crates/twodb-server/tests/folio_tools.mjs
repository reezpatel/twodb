// What the tests of Folio share, on top of the tools of Tacktick.
import { tools } from "./tacktick_tools.mjs";

const CODES = { Enter: 13, Escape: 27, Tab: 9, Backspace: 8, Delete: 46, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35 };
/** Of the keys that are held. */
export const [ALT, CTRL, SHIFT] = [1, 2, 8];
let last = 0;
/** An id as the apps make them. */
export const id = () => "01MAJF" + "0".repeat(12) + (++last).toString().padStart(8, "0");

export function folioTools(b) {
  const t = tools(b, "folio-workspace");
  const { cdp, run, js, wait, untilSame, until, press, keys } = t;

  /** One key as a real keyboard sends it. */
  const key = async (key, modifiers = 0) => {
    const code = CODES[key];
    const text = key === "Enter" ? "\r" : key.length === 1 && !(modifiers & CTRL) ? key : undefined;
    const more = { key, modifiers, windowsVirtualKeyCode: code ?? (/[a-z0-9 ]/i.test(key) ? key.toUpperCase().charCodeAt(0) : 186), code: code ? key : /[a-z]/i.test(key) ? "Key" + key.toUpperCase() : /\d/.test(key) ? "Digit" + key : "" };
    const commands = modifiers & CTRL && key === "a" ? ["selectAll"] : undefined;
    await cdp("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...(text ? { text } : {}), ...(commands ? { commands } : {}), ...more });
    await cdp("Input.dispatchKeyEvent", { type: "keyUp", ...more });
  };
  const write = async (text) => {
    for (const c of text) await key(c === "\n" ? "Enter" : c);
  };
  /** As the page asks the server, in one space; the one of the address if none is given. */
  const call = (method, params = {}, space) =>
    run(`(async () => {
      const ask = async (method, params, scope) => { const r = await (await fetch("/api/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params, scope }) })).json(); if (r.error) throw new Error(method + ": " + r.error.message); return r.result; };
      const w = localStorage.getItem("folio-workspace");
      const all = (await ask("kernel.account", {})).workspaces;
      const workspace = w ?? (all.find((x) => x.is_default) ?? all[0]).id;
      const space = ${js(space ?? null)} ?? location.pathname.match(/\\/folio\\/([0-9A-Z]{26})/)?.[1] ?? localStorage.getItem("folio-space " + workspace);
      return ask(${js(method)}, ${js(params)}, { workspace, spaces: space ? [space] : [] }); })()`);
  /** Blocks as `text:Hello {bold world}`, moved in by their depth. */
  const lines = (blocks) =>
    blocks.map((b) => {
      const piece = (p) => (p.break ? "/" : p.page ? "@" : p.marks || p.link ? `{${[...(p.marks ?? []), ...(p.link ? [p.link] : [])].join()} ${p.text}}` : p.text);
      const { text, ...more } = b.content;
      const about = b.kind === "todo" ? (more.done ? "[x] " : "[ ] ") : b.kind === "heading" ? "#".repeat(more.level) + " " : b.kind === "code" ? more.code : b.kind === "image" || b.kind === "file" ? more.name : "";
      return "  ".repeat(b.depth) + b.kind + ":" + about + (text ?? []).map(piece).join("");
    });
  const pageId = () => run("location.pathname.match(/\\/p\\/([0-9A-Z]{26})/)?.[1]");
  const saved = async (page) => lines((await call("folio.page.get", { id: page ?? (await pageId()) })).blocks);
  /** What the page shows, without the server. */
  const shown = () => run(`[...document.querySelectorAll("[data-slot=page-editor] [role=textbox] > *")].filter((e) => e.checkVisibility()).map((e) => e.innerText.trim())`);
  const text = (n = 0) => `[...document.querySelectorAll("[data-slot=page-editor] [role=textbox] > *")][${n}]`;
  /** Puts the cursor at the end of a line, with the mouse. */
  const into = async (n) => {
    await t.click(`line ${n}`, text(n));
    await key("End");
  };
  const isSaved = () => until("everything being saved", `[...document.querySelectorAll("header")].some((h) => /\\bSaved\\b/.test(h.innerText))`);
  const treeOf = (label = "Pages") => run(`[...(document.querySelector('ul[aria-label="${label}"]')?.children ?? [])].map((li) => li.querySelector("[data-row-open]")?.getAttribute("aria-label"))`);
  const row = (name, label = "Pages") => `[...document.querySelectorAll('ul[aria-label="${label}"] > li')].find((li) => li.querySelector("[data-row-open]")?.getAttribute("aria-label") === ${js(name)})`;
  /** From the menu of a page in the tree. */
  const menu = async (name, entry, label) => {
    // Rows above may just have come or gone, so the mouse follows.
    for (let i = 0; i < 40; i++) {
      const at = await run(`(() => { const e = ${row(name, label)}; if (!e) return; e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect(); return { x: r.left + 60, y: r.top + r.height / 2 }; })()`);
      if (at) await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
      await wait(60);
      if (await run(`!!(${row(name, label)})?.querySelector('[aria-label^="Options of"]')?.checkVisibility()`)) break;
    }
    await t.click(`the options of ${name}`, `(${row(name, label)}).querySelector('[aria-label^="Options of"]')`);
    if (entry) await press(entry, "[role=menuitem]");
  };
  const newPage = async (title) => {
    const button = `document.querySelector('aside section[data-active="true"] button[aria-label^="New page in "]') ?? [...document.querySelectorAll('aside section')].find((s) => s.querySelector('[data-row-open][aria-current="page"]'))?.querySelector('button[aria-label^="New page in "]')`;
    const section = await run(`(() => { const e = ${button}; return e?.getAttribute("aria-label").slice("New page in ".length); })()`);
    for (let i = 0; i < 40; i++) {
      const at = await run(`(() => { const e = ${button}; if (!e) return; const r = e.closest("section").getBoundingClientRect(); return { x: r.left + 40, y: r.top + 12 }; })()`);
      if (at) await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
      await wait(60);
      if (await run(`!!${button}?.checkVisibility()`)) break;
    }
    await press(`New page in ${section}`, "aside button");
    await until("the title of the new page", `document.activeElement?.getAttribute("aria-label") === "Title" && document.activeElement.value === ""`);
    if (title) await cdp("Input.insertText", { text: title });
    return pageId();
  };
  const go = async (page) => {
    await b.open(`/w/${await run("location.pathname.split('/')[2]")}/folio/${await run("location.pathname.split('/')[4]")}/p/${page}`);
    await until("the text", `!!document.querySelector("[data-slot=page-editor] [role=textbox]")`);
  };
  const paste = (data) => run(`(() => { const d = new DataTransfer(); for (const [k, v] of Object.entries(${js(data)})) d.setData(k, v); document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); })()`);
  /** Moves the mouse in steps while its button is down. */
  const dragTo = async (from, to, { drop = true } = {}) => {
    const mouse = (type, p, buttons = 1) => cdp("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: "left", buttons, clickCount: 1 });
    await mouse("mouseMoved", from, 0);
    await mouse("mousePressed", from);
    for (let i = 1; i <= 10; i++) await mouse("mouseMoved", { x: from.x + ((to.x - from.x) * i) / 10, y: from.y + ((to.y - from.y) * i) / 10 }), await wait(16);
    await wait(80);
    if (drop) await mouse("mouseReleased", to);
    return () => mouse("mouseReleased", to);
  };
  const box = (e) => run(`(() => { const r = (${e}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; })()`);
  return { ...t, key, write, call, lines, saved, shown, text, into, isSaved, pageId, treeOf, row, menu, newPage, go, paste, dragTo, box, untilSaved: (what, should, page) => untilSame(what, () => saved(page), should) };
}

/** A mouse, which a server without a screen does not have. Without one, nothing appears under the pointer. */
export const MOUSE = { args: ["--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4"] };

/** Asha, who made the server, and Ben, who came by an invite. Both have the first space of the workspace open. */
export async function two(b) {
  const asha = folioTools(b);
  await asha.signUp();
  const me = await asha.call("kernel.me");
  const { code } = await asha.call("kernel.invite.create", {});
  const window = await b.another();
  const ben = folioTools(window);
  await window.open("/sign-in#invite=" + code);
  await window.see("Join");
  await window.type("Your name", "Ben Okri");
  await window.press("Create account with a passkey");
  await window.until("Ben in the workspace", `location.pathname !== "/sign-in"`);
  await window.see("workspace");
  for (const w of [asha, ben]) {
    await w.open(`/folio?workspace=${me.workspace}`);
    await w.see("No page yet");
  }
  return { asha, ben, workspace: me.workspace };
}
