// What the tests of databases of Folio share.
import { id } from "./folio_tools.mjs";

/** `t` are the tools of Folio of one window. */
export function dbTools(b, t) {
  const { run, js, cdp, key, write, click, press, until, untilSame, call, wait } = t;
  /** From a list that opens. What a formula offers is always there and no such list. */
  const choose = async (list, option) => {
    const open = `[...document.querySelectorAll("[role=listbox]")].some((l) => l.getAttribute("aria-label") !== "Properties and functions")`;
    await press(list, "[role=combobox]");
    await until(`the list "${list}"`, open);
    await press(option, "[role=option]");
    await until("the list closing", `!(${open})`);
  };
  const grid = `document.querySelector("[data-slot=data-grid]")`;
  const line = (row) => `[...document.querySelectorAll("[data-slot=data-grid] [data-line]")].find((l) => l.querySelector("[role=rowheader]") && (l.querySelector("[role=rowheader] > div")?.innerText.trim() || "Untitled") === ${js(row)})`;
  const columnId = (name) => `document.querySelector('[data-slot=data-grid] [aria-label="${name}, column"]').closest("[data-column]").dataset.column`;
  const cell = (row, column) => `(${line(row)}).querySelector('[data-column="' + ${columnId(column)} + '"]')`;
  /** The table as text, from the top, with groups as `= name number`. */
  const table = (columns) =>
    run(`(() => { const ids = ${js(columns)}.map((n) => document.querySelector('[data-slot=data-grid] [aria-label="' + n + ', column"]')?.closest("[data-column]").dataset.column);
      const all = [...document.querySelectorAll("[data-slot=data-grid] [data-line]")].sort((a, b) => a.offsetTop - b.offsetTop);
      return all.flatMap((l) => { const g = l.querySelector("button[aria-expanded]"); if (g && !l.querySelector("[role=rowheader]")) return ["= " + g.getAttribute("aria-label")]; if (!l.querySelector("[role=rowheader]")) return [];
        return [ids.map((i) => { const c = l.querySelector('[data-column="' + i + '"]'); const box = c?.querySelector("[data-toggle]"); return box ? (box.getAttribute("aria-label") === "Checked" ? "x" : "-") : [...(c?.querySelector(":scope > div")?.children ?? [])].map((x) => x.innerText.trim().replaceAll("\\n", ",")).join(); }).join(" | ")]; }); })()`);
  const tableIs = (what, columns, should) => untilSame(what, () => table(columns), should);
  const twice = async (row, column) => {
    await click(`${row}, ${column}`, cell(row, column));
    await key("Enter");
  };
  /** Writes in a cell with the keyboard. */
  const put = async (row, column, text) => {
    await click(`${row}, ${column}`, cell(row, column));
    // The keyboard was there already, so the press began to write behind the old value.
    await run(`document.activeElement.closest("[data-editing]") && document.activeElement.select()`);
    await write(text);
    await key("Enter");
  };
  const newColumn = async (name, type, more) => {
    await press("New property");
    await t.fill("Name", name);
    if (type !== "Text") await choose("Type", type);
    if (more) await more();
    await press("Add", "[role=dialog] button");
    await until(`the column ${name}`, `!!document.querySelector('[aria-label="${name}, column"]')?.isConnected || !document.querySelector("[role=dialog]")`);
  };
  const columnMenu = async (name, entry) => {
    await click(`the column ${name}`, `document.querySelector('[data-slot=data-grid] [aria-label="${name}, column"]')`);
    await press(entry, "[role=menuitem]");
  };
  const noDialog = () => until("no dialog", `!document.querySelector("[role=dialog], [role=menu]")`);
  /** What the server has. */
  const info = (d) => call("folio.database.get", { id: d });
  const rows = async (d, more = {}) => (await call("folio.row.list", { database: d, sort: [], today: "2026-12-26 Europe/Berlin", trashed: false, count: 200, ...more })).rows;
  const save = (d, add, edit = []) => call("folio.row.save", { database: d, add, edit, today: "2026-12-26 Europe/Berlin" });
  /** A database with rows, made without the screen. `columns`: name to type. Gives ids by name. */
  const made = async (title, columns, names = [], fill = () => ({}), choices = {}, place = "a0") => {
    const db = id();
    const ids = Object.fromEntries(Object.keys(columns).map((c) => [c, id()]));
    const got = await call("folio.database.create", { id: db, page: { id: db, parent: null, title, icon: "", place }, columns: Object.entries(columns).map(([name, settings], i) => ({ id: ids[name], name, settings, place: "b" + String(i).padStart(2, "0") + "V" })) });
    ids.Name = got.columns.find((c) => c.settings === "Title").id;
    const pick = {};
    for (const [column, all] of Object.entries(choices)) {
      const list = Object.entries(all).map(([name, color], i) => ({ id: (pick[name] = id()), name, color, place: "a" + i }));
      await call("folio.column.choices", { column: ids[column], choices: list });
    }
    const list = names.map((n, i) => ({ id: id(), place: "b" + i.toString(36).padStart(4, "0") + "V", cells: { [ids.Name]: { Text: n }, ...Object.fromEntries(Object.entries(fill(n, i, pick)).map(([c, v]) => [ids[c], v])) }, from: null, template: false }));
    for (let i = 0; i < list.length; i += 500)
      for (let left = 200; ; left--) {
        // The server only takes so many requests in a minute.
        const e = await save(db, list.slice(i, i + 500)).then(() => undefined, (e) => e);
        if (!e) break;
        if (!left || !/Too many/.test(String(e))) throw e;
        await wait(500);
      }
    return { id: db, ids, pick, rows: Object.fromEntries(list.slice(0, 500).map((r, i) => [names[i], r.id])), view: got.views[0].id };
  };
  const openDb = async (d, more = "") => {
    await t.open(`/w/${await run("location.pathname.split('/')[2]")}/folio/${await run("location.pathname.split('/')[4]")}/p/${d}${more}`);
    await until("the database", `!!document.querySelector("[data-slot=view-tabs]")`);
  };
  const pasteInto = (text) => t.paste({ "text/plain": text });
  const copied = () => run(`(() => { const d = new DataTransfer(); document.activeElement.dispatchEvent(new ClipboardEvent("copy", { clipboardData: d, bubbles: true, cancelable: true })); return d.getData("text/plain"); })()`);
  const toast = (text) => until(`the message ${text}`, `document.body.innerText.includes(${js(text)})`);
  /** The button in the message with this text, as there may be several messages. */
  const undo = (text) => click(`Undo of ${text}`, `[...document.querySelectorAll("button")].find((b) => { if (b.textContent.trim() !== "Undo" || b.closest("[role=dialog]")) return false; let e = b; while (e.parentElement && [...e.parentElement.querySelectorAll("button")].filter((x) => x.textContent.trim() === "Undo").length === 1) e = e.parentElement; return e.innerText.includes(${js(text)}); })`);
  return { ...t, choose, rowId: id, undo, grid, line, cell, table, tableIs, twice, put, newColumn, columnMenu, noDialog, info, rows, save, made, openDb, pasteInto, copied, toast };
}
