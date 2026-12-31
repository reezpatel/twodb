// What the tests of Tacktick share. Everything is done with a real mouse and real keys, so what is covered, cut off or
// hidden cannot be used.
import { readFileSync } from "node:fs";

const { URL_START, SETUP } = process.env;
const AXE = readFileSync(new URL("../../../node_modules/axe-core/axe.min.js", import.meta.url), "utf8");

// Where it is, so that a test which waits forever says for what. If there are several people, it is that of the last one.
let step = "the start";

/** `own` is where the page keeps the id of the open workspace. */
export function tools(b, own = "tacktick-workspace") {
  const { cdp, see, type, picture, control } = b;
  const until = (what, expression) => (step = what, b.until(what, `(() => { ${FIND} return !!(${expression}); })()`));
  // What is on top: a list that is open, a menu, a dialog, otherwise the page.
  const FIND = `
    window.tops = () => { const all = [...document.querySelectorAll('[role=dialog],[role=menu],[role=listbox]')].filter((d) => d.dataset.state !== "closed" && d.checkVisibility()); return all.length ? [all.at(-1), ...all.filter((d) => d.contains(document.activeElement) && d !== all.at(-1)), ...document.querySelectorAll("[data-slot=toaster]")] : [document.body]; };
    window.said = (e) => { const c = e.cloneNode(true); c.querySelectorAll("[aria-hidden=true]").forEach((x) => x.remove()); return c.textContent; };
    window.nameOf = (e) => (e.getAttribute("aria-label") ?? (e.id ? document.querySelector('label[for="' + CSS.escape(e.id) + '"]')?.textContent : null) ?? said(e)).trim();
    window.byName = (what, name) => { for (const t of tops()) { const e = [...t.querySelectorAll(what)].find((e) => nameOf(e) === name && !e.disabled && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !e.closest("[inert]")); if (e) return e; } };
    window.pointOf = (e) => {
      if (!e) return;
      e.scrollIntoView({ block: "center", inline: "nearest" });
      const r = e.getBoundingClientRect();
      // A row is one large button with others on top of it.
      for (const [x, y] of [[0.5, 0.5], [0.3, 0.3], [0.1, 0.5], [0.5, 0.2], [0.5, 0.85]].map(([a, b]) => [r.left + r.width * a, r.top + r.height * b])) {
        const hit = document.elementFromPoint(x, y);
        if (hit && (hit === e || e.contains(hit))) return { x, y };
      }
    };`;
  const js = JSON.stringify;
  // `FIND` is there on every page, also for expressions of the test itself.
  const run = (expression) => b.run(`${FIND} ${expression}`);
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const sorted = (x) => JSON.stringify(x, (_, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v));
  const same = (what, is, should) => {
    if (sorted(is) !== sorted(should)) throw new Error(`${what}: ${js(is)} instead of ${js(should)}`);
  };
  const PRESS = "button, a, [role=menuitem], [role=menuitemradio], [role=option], [role=switch], [role=checkbox], [role=radio]";
  const mouse = (type, x, y, more = {}) => cdp("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" && !more.buttons ? "none" : "left", clickCount: 1, ...more });
  const clickAt = async ({ x, y }) => {
    await mouse("mouseMoved", x, y);
    await mouse("mousePressed", x, y);
    await mouse("mouseReleased", x, y);
  };
  const watch = setInterval(() => {
    if (step === watch.last) (console.error("it has been waiting for a long time at: " + step), process.exit(1));
    watch.last = step;
  }, 40_000);
  watch.unref();
  /** Clicks what an expression gives, once it stands still and nothing is in front of it. */
  const click = async (what, expression) => {
    step = "press " + what;
    let last, point;
    for (let i = 0; i < 200; i++) {
      point = await run(`(() => { return pointOf(${expression}); })()`).catch(() => undefined);
      if (point && last && point.x === last.x && point.y === last.y) return clickAt(point);
      last = point;
      await wait(40);
      // On a slow computer nothing may have been drawn meanwhile, so it only seems to stand still. A page in the background draws nothing.
      await run("new Promise((ok) => { setTimeout(ok, 500); requestAnimationFrame(() => requestAnimationFrame(ok)); })").catch(() => undefined);
    }
    throw new Error(`${what} cannot be pressed: ${await run(`(() => { const e = ${expression}; const r = e?.getBoundingClientRect(); return e ? "something covers it: " + document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.outerHTML.slice(0, 200) : "it is not there. " + tops().map((t) => t.innerText).join(" -- ").slice(0, 1200); })()`)}`);
  };
  const press = (name, what = PRESS) => click(`"${name}"`, `byName(${js(what)}, ${js(name)})`);
  /** From a list that opens. */
  const choose = async (list, option) => {
    await press(list, "[role=combobox]");
    await until(`the list "${list}"`, `!!document.querySelector("[role=listbox]")`);
    await press(option, "[role=option]");
    await until("the list closing", `!document.querySelector("[role=listbox]")`);
  };
  const keys = async (text, modifiers = 0) => {
    for (const key of [text].flat()) {
      const code = { Enter: 13, Escape: 27, Tab: 9, Backspace: 8, ArrowDown: 40, ArrowUp: 38 }[key];
      const more = code ? { windowsVirtualKeyCode: code, code: key } : { windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) };
      await cdp("Input.dispatchKeyEvent", { type: "keyDown", key, modifiers, ...(code && key !== "Enter" ? {} : { text: key === "Enter" ? "\r" : modifiers & 2 ? undefined : key }), ...more });
      await cdp("Input.dispatchKeyEvent", { type: "keyUp", key, modifiers, ...more });
      await wait(20);
    }
  };
  /** Into the field with this name, instead of what is there. */
  const fill = async (name, text, { enter = false, leave = false } = {}) => {
    step = `fill ${name} with ${text}`;
    const field = `byName("input:not([type=checkbox]), textarea", ${js(name)})`;
    // A menu that closes gives the keyboard back to its button.
    await until("menus closing", `!document.querySelector("[role=menu]")`);
    await until(`a field "${name}"`, `(() => { return !!${field} && !${field}.readOnly; })()`);
    const typed = await run(`(() => { const f = ${field}; f.scrollIntoView({ block: "center" }); f.focus(); f.select?.(); return f.type; })()`);
    if (["date", "time"].includes(typed)) {
      // These are not typed into like others: their parts depend on the language of the browser.
      await run(`(() => { const f = ${field}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(f, ${js(text)}); f.dispatchEvent(new Event("input", { bubbles: true })); f.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    } else if (text) await cdp("Input.insertText", { text });
    else await keys("Backspace");
    if (enter) await keys("Enter");
    if (leave) await run("document.activeElement.blur()");
  };
  const value = (name) => run(`(() => { return byName("input, textarea", ${js(name)})?.value; })()`);
  const is = (what, expression) => until(what, `(() => { return !!(${expression}); })()`);
  const has = (name, what = PRESS) => is(`"${name}"`, `byName(${js(what)}, ${js(name)})`);
  const hasNot = (name, what = PRESS) => is(`"${name}" going away`, `!byName(${js(what)}, ${js(name)})`);
  /** Never there while it could still come. */
  const never = async (what, expression, ms = 600) => {
    for (const end = Date.now() + ms; Date.now() < end; await wait(50)) if (await run(`(() => { return !!(${expression}); })()`)) throw new Error(what);
  };
  /**
   * Also with the rules for people who need another way to use it. Behind an open menu nothing can be reached, so only the
   * menu counts. One rule is off: it takes "Mo" for Monday and "3/8" for "3 of 8" as different names.
   */
  const look = async (name) => {
    step = "look at " + name;
    await picture(name);
    if (!(await run("!!window.axe"))) await run(AXE + `;axe.configure({ rules: [{ id: "scrollable-region-focusable", selector: "*:not([contenteditable=true] *):not([role=listbox])" }] });0`); // the cursor and the arrow keys scroll them
    const found = await run(`axe.run([...document.querySelectorAll("[role=menu]")].at(-1) ?? document, { resultTypes: ["violations"], rules: { "page-has-heading-one": { enabled: false }, region: { enabled: false }, "label-content-name-mismatch": { enabled: false } } }).then((r) => r.violations.map((v) => v.id + ": " + v.nodes.slice(0, 4).map((n) => n.target.join(" ") + " " + n.html.slice(0, 160)).join(" | ")))`);
    if (!found.length) return;
    if (process.env.GO_ON) console.error(`AXE ${name}:\n   ${found.join("\n   ")}`);
    else throw new Error(`${name}: ${found.join("; ")}`);
  };
  const signUp = async () => {
    await b.open("/");
    await type("Your name", "Asha Rao");
    await type("Setup code", SETUP);
    await b.press("Create account with a passkey");
    // The first page is the Workspaces dialog of the first workspace, so the account is known. The
    // dialog covers the ribbon with the apps, so the page goes to the workspace itself instead.
    await b.until("the first page", `document.querySelector('[role=dialog] nav[aria-label$="workspace"]') !== null`);
    await b.open(await run("location.pathname.split('/')[2]").then((id) => `/w/${id}`));
    await b.until("the workspace", `!document.querySelector('[role=dialog]') && document.body.innerText.includes("Everything in this workspace.")`);
  };
  /** As the page itself asks the server. */
  const call = (method, params = {}) =>
    run(`(async () => { const w = localStorage.getItem(${js(own)}); const all = await (await fetch("/api/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "kernel.account", params: {} }) })).json();
      const workspace = w ?? (all.result.workspaces.find((x) => x.is_default) ?? all.result.workspaces[0]).id;
      const ask = async (method, params, spaces) => { const r = await (await fetch("/api/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params, scope: { workspace, spaces } }) })).json(); if (r.error) throw new Error(${js(method)} + ": " + r.error.message); return r.result; };
      const spaces = (await ask("kernel.spaces", {})).map((s) => s.id);
      return ask(${js(method)}, ${js(params)}, spaces); })()`);
  /** Somebody else, by an invite. Gives a function that calls methods as them. */
  const second = async () => {
    const me = await call("kernel.me");
    const { code } = await call("kernel.invite.create", {});
    const spaces = (await call("kernel.spaces")).map((s) => s.id);
    const ask = async (key, method, params = {}, scope = {}) => (await fetch(URL_START + "/api/rpc", { method: "POST", headers: { authorization: "Bearer " + key }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params, scope }) })).json();
    const all = JSON.parse(await control("join/" + code));
    for (const key of all) {
      const who = await ask(key, "kernel.me");
      if (who.result?.workspace !== me.workspace) continue;
      const as = async (method, params) => {
        const { error, result } = await ask(key, method, params, { spaces });
        if (error) throw new Error(`${method}: ${error.message}`);
        return result;
      };
      return Object.assign(as, { user: who.result.user });
    }
    throw new Error("there is no key for this workspace");
  };
  /** The page asks for changes, as after 15 seconds. */
  const ticket = async (name) => call("tacktick.ticket.get", { ticket: name });
  const drag = async (from, to, below = 0.75) => {
    const at = (e, part) => run(`(() => { const e = ${e}; e.scrollIntoView({ block: "nearest", inline: "nearest" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height * ${part} }; })()`);
    const a = await at(from, 0.6);
    await mouse("mouseMoved", a.x, a.y);
    await mouse("mousePressed", a.x, a.y);
    await mouse("mouseMoved", a.x + 10, a.y + 10, { buttons: 1 });
    await wait(60);
    const c = await at(to, below);
    for (let i = 1; i <= 8; i++) {
      await mouse("mouseMoved", a.x + ((c.x - a.x) * i) / 8, a.y + ((c.y - a.y) * i) / 8, { buttons: 1 });
      await wait(20);
    }
    await wait(60);
    return { drop: () => mouse("mouseReleased", c.x, c.y) };
  };
  const card = (title) => `[...document.querySelectorAll("[data-card]")].find((c) => c.textContent.includes(${js(title)}))`;
  const column = (name) => `[...document.querySelectorAll("[data-column]")].find((c) => c.getAttribute("aria-label") === ${js(name)})`;
  /** The titles in a column, from the top. */
  const cards = (name) => run(`[...${column(name)}.querySelectorAll("[data-card] [data-slot=board-card] > button")].map((b) => b.getAttribute("aria-label").replace(/^\\S+ /, ""))`);
  /** The titles of a list, with those of its parts. */
  const rows = () => run(`[...document.querySelectorAll("main [data-slot=virtual-list] [role=listitem]")].map((r) => r.querySelector("[data-slot=task-row] > button")?.getAttribute("aria-label").replace(/^\\S+ /, "") ?? "= " + r.innerText.split("\\n")[0])`);
  const until_same = async (what, get, should) => {
    step = what;
    let now;
    for (let i = 0; i < 200; i++, await wait(50)) if (sorted((now = await get().catch(() => undefined))) === sorted(should)) return;
    same(what, now, should);
  };
  return { ...b, run, until, js, wait, same, untilSame: until_same, press, choose, keys, fill, value, is, has, hasNot, never, look, signUp, call, second, ticket, drag, card, cards, column, rows, click, clickAt, URL_START };
}
/** `2026-12-31`, so many days from today, where this computer is. */
export const day = (n = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
