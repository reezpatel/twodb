// One story from a new space to an export: a page with text, two databases with a relation, a rollup, a formula, own SQL on the page, a
// template, and what is in the ZIP. Started by folio.rs.
import { inflateRawSync } from "node:zlib";
import { browser } from "./browser.mjs";
import { folioTools, MOUSE } from "./folio_tools.mjs";
import { dbTools } from "./folio_db_tools.mjs";

/** The files of a ZIP by their names. */
function unzip(b) {
  const files = {};
  let at = b.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
  const count = b.readUInt16LE(at + 10);
  at = b.readUInt32LE(at + 16);
  for (let i = 0; i < count; i++) {
    const [how, size, name, more, comment, start] = [b.readUInt16LE(at + 10), b.readUInt32LE(at + 20), b.readUInt16LE(at + 28), b.readUInt16LE(at + 30), b.readUInt16LE(at + 32), b.readUInt32LE(at + 42)];
    const from = start + 30 + b.readUInt16LE(start + 26) + b.readUInt16LE(start + 28);
    const data = b.subarray(from, from + size);
    files[b.subarray(at + 46, at + 46 + name).toString()] = (how ? inflateRawSync(data) : data).toString();
    at += 46 + name + more + comment;
  }
  return files;
}

await browser(async (b) => {
  const t = dbTools(b, folioTools(b));
  const { run, until, see, same, press, key, write, fill, choose, untilSame, tableIs, newColumn, columnMenu, noDialog, info, rows, click, cell, put, call, js, wait, cdp } = t;
  await t.signUp();
  // A space of its own, made in the hub.
  const space = await run(`(async () => { const ask = async (method, params, scope) => { const r = await (await fetch("/api/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params, scope }) })).json(); if (r.error) throw new Error(r.error.message); return r.result; };
    const workspace = (await ask("kernel.account", {})).workspaces[0].id; return ask("kernel.space.create", { name: "Bakery" }, { workspace, spaces: [] }); })()`);
  await b.open(`/folio/${space}`);
  await see("Bakery");
  await see("Use + in this section to make the first page.");

  const page = await t.newPage("Plan for spring");
  await key("Enter");
  await write("We bake more.");
  await key("Enter");
  await write("- Bread\\nCake".replace("\\n", "\n"));
  await t.untilSaved("the text", ["text:We bake more.", "bullet:Bread", "bullet:Cake"], page);

  // Two databases below it.
  const database = async (name) => {
    await press("New database or from a template");
    await press("New database", "[role=menuitem]");
    await until("its title", `document.activeElement?.getAttribute("aria-label") === "Title" && document.activeElement.value === ""`);
    await write(name);
    await key("Enter");
    const d = await t.pageId();
    await untilSame(`${name} in the menu`, async () => (await t.treeOf()).includes(name), true);
    await call("folio.page.move", { id: d, parent: page, place: "a" + (name === "Shops" ? 1 : 2), agreed: 0 });
    return d;
  };
  const add = async (names) => {
    for (const n of names) {
      await press("New row", "[data-slot=data-grid] button");
      await write(n);
      await key("Enter");
    }
    await tableIs("the rows", ["Name"], names);
  };
  const shops = await database("Shops");
  await add(["Market", "Station"]);
  const orders = await database("Orders");
  await add(["Rolls", "Pies", "Tarts"]);
  await newColumn("Pieces", "Number");
  await put("Rolls", "Pieces", "40");
  await put("Pies", "Pieces", "5");
  await put("Tarts", "Pieces", "8");
  await newColumn("Shop", "Relation", async () => { await choose("Database", "Shops"); });
  for (const [row, shop] of [["Rolls", "Market"], ["Pies", "Station"], ["Tarts", "Market"]]) {
    await click("the cell", cell(row, "Shop"));
    await key("Enter");
    await press(shop, "[role=option]");
    await key("Escape");
    await noDialog();
  }
  await tableIs("linked", ["Name", "Shop"], ["Rolls | Market", "Pies | Station", "Tarts | Market"]);
  await t.openDb(shops);
  await newColumn("Total", "Rollup", async () => {
    await choose("Relation", "Orders");
    await choose("Property of the linked rows", "Pieces");
  });
  await newColumn("Boxes", "Formula", async () => {
    await fill("Formula", "ceil({Total} / 10)");
    await see("Market:");
  });
  await tableIs("calculated", ["Name", "Total", "Boxes"], ["Market | 48 | 5", "Station | 5 | 1"]);

  // Own SQL on the page.
  await t.go(page);
  await t.into(2);
  await key("Enter");
  await key("Enter");
  await write("/query");
  await press("Query", "[role=option]");
  await fill("Title", "Pieces of each shop");
  await choose("Names of", "Shops");
  // It was made without a title, and got the name with that.
  const table = (await info(shops)).sql_name;
  same("the name in SQL", table, "shops");
  await until("the names in SQL", `[...document.querySelectorAll('[aria-label="Names in SQL"] button')].map((x) => x.textContent).join().startsWith("${table},id,name,orders,total,boxes")`);
  await press(`Write ${table}`);
  same("a query to begin with", await run(`document.querySelector('textarea[aria-label="Query"]').value`), `SELECT * FROM ${table}`);
  // A mistake is shown where it is.
  await fill("Query", `SELECT name, totl FROM ${table} ORDER BY name`);
  await press("Run", "[role=dialog] button");
  await until("the mistake", `/totl/.test(document.querySelector("[role=dialog] [role=alert]")?.innerText) && document.querySelector("[data-mistake]")?.textContent === "totl"`);
  await fill("Query", `SELECT name, total FROM ${table} ORDER BY name`);
  await until("no mistake while writing", `!document.querySelector("[data-mistake]")`);
  await press("Run", "[role=dialog] button");
  const result = (where) => run(`[...document.querySelectorAll(${js(where + " [data-slot=result-table] tbody tr")})].map((r) => [...r.children].map((c) => c.innerText.trim()).join(" | "))`);
  await untilSame("tried", () => result("[role=dialog]"), ["Market | 48", "Station | 5"]);
  await press("Save", "[role=dialog] button");
  await noDialog();
  await untilSame("on the page", () => result("[data-slot=page-editor]"), ["Market | 48", "Station | 5"]);
  await untilSame("saved", async () => (await call("folio.page.get", { id: page })).blocks.find((x) => x.kind === "sql")?.content, { sql: `SELECT name, total FROM ${table} ORDER BY name`, title: "Pieces of each shop" });
  await run("location.reload()");
  await untilSame("it runs when the page is shown", () => result("[data-slot=page-editor]"), ["Market | 48", "Station | 5"]);
  // Another table that is not of Folio.
  await press("Edit the query");
  await fill("Query", "SELECT * FROM cord__message");
  await press("Run", "[role=dialog] button");
  await until("refused", `/cannot be used here/.test(document.querySelector("[role=dialog] [role=alert]")?.innerText)`);
  await press("Cancel", "[role=dialog] button");
  await noDialog();
  // The name of a property in SQL can be another one.
  await t.openDb(shops);
  // That of the database too, but not one that another has.
  const rename = async (name) => {
    await press("More of this database");
    await press("Name in SQL", "[role=menuitem]");
    await fill("Name in SQL", name);
    await press("Save", "[role=dialog] button");
  };
  await rename("all_pages");
  await until("it is taken", `/has this name/.test(document.querySelector("[role=dialog]")?.innerText)`);
  await press("Cancel", "[role=dialog] button");
  await noDialog();
  for (const name of ["markets", table]) {
    await rename(name);
    await noDialog();
    await untilSame("the database in SQL", async () => (await info(shops)).sql_name, name);
  }
  await columnMenu("Total", "Edit the property");
  await press("For own SQL");
  await fill("Name in SQL", "pieces");
  await press("Save", "[role=dialog] button");
  await noDialog();
  await untilSame("another name in SQL", async () => (await info(shops)).columns.find((c) => c.name === "Total").sql_name, "pieces");
  await t.go(page);
  await until("the query says it", `/total/i.test(document.querySelector("[data-slot=page-editor] [role=alert], [data-slot=page-editor] [data-slot=alert]")?.innerText)`);
  await press("Edit the query");
  await fill("Query", `SELECT name, pieces FROM ${table} ORDER BY name`);
  await press("Save", "[role=dialog] button");
  await noDialog();
  await untilSame("right again", () => result("[data-slot=page-editor]"), ["Market | 48", "Station | 5"]);

  // A template with marks, which are explained and filled in.
  const template = await t.newPage("Notes of {{me}}");
  await key("Enter");
  await write("Written on {{today}}");
  await t.isSaved();
  await t.menu("Notes of {{me}}", "Use as template");
  await see("This is a template");
  await press("New database or from a template");
  await press("Notes of {{me}}", "[role=menuitem]");
  await until("the new page", `document.querySelector("[aria-label=Title]")?.value === "Notes of Asha Rao" && !location.pathname.includes(${js(template)})`);
  const day = await run(`new Date().toLocaleDateString("sv")`);
  await untilSame("with the day here", () => t.shown(), [`Written on ${day}`]);
  await run(`(() => { return !document.body.innerText.includes("This is a template"); })()`);

  // The export of everything below the page. Closing its dialog does not lose it.
  await run(`(() => { window.saved = []; HTMLAnchorElement.prototype.click = function () { window.saved.push(this.href); }; })()`);
  await t.menu("Plan for spring", "Export");
  await choose("What", "Everything below it too");
  await press("Export", "[role=dialog] button");
  await until("it runs", `/Exporting|is ready/.test(document.querySelector("[role=dialog]")?.innerText)`);
  await key("Escape");
  await noDialog();
  await until("a line says that it is ready", `document.querySelector("[data-slot=banner]")?.innerText.includes("The export of “Plan for spring” is ready.")`);
  await press("Open the export of Plan for spring");
  await press("Download", "[role=dialog] button");
  await until("a link", "window.saved.length === 1");
  const bytes = await run(`(async () => { const b = new Uint8Array(await (await fetch(window.saved[0])).arrayBuffer()); let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); })()`);
  const files = unzip(Buffer.from(bytes, "base64"));
  same("its files", Object.keys(files).sort(), ["Plan for spring.md", "Plan for spring/Orders.csv", "Plan for spring/Shops.csv"]);
  for (const text of ["We bake more.", "- Bread", "Pieces of each shop"]) if (!files["Plan for spring.md"].includes(text)) throw new Error(`“${text}” is not in ${files["Plan for spring.md"]}`);
  if (!/^.?Name,Orders,Total,Boxes\r?\nMarket,"?Rolls, Tarts"?,48,5\r?\n/.test(files["Plan for spring/Shops.csv"])) throw new Error(files["Plan for spring/Shops.csv"]);
  await press("Close", "[role=dialog] button");
  await noDialog();
  await until("it is not shown any more", `!document.querySelector("[data-slot=banner]")`);

  // One view of a database.
  await t.openDb(orders);
  await run(`(() => { window.saved = []; HTMLAnchorElement.prototype.click = function () { window.saved.push(this.href); }; })()`);
  await press("Filter");
  await press("Add condition", "[role=dialog] button");
  await choose("Property", "Pieces");
  await choose("Condition", ">");
  await fill("Value", "6");
  await key("Escape");
  await noDialog();
  await tableIs("two are shown", ["Name"], ["Rolls", "Tarts"]);
  await press("More of this database");
  await press("Export", "[role=menuitem]");
  await press("Export", "[role=dialog] button");
  await press("Download", "[role=dialog] button");
  await until("a link", "window.saved.length === 1");
  const csv = await run(`(async () => (await fetch(window.saved[0])).text())()`);
  same("only what the view shows", csv.replace("\ufeff", "").trim().split(/\r?\n/).map((l) => l.split(",")[0]), ["Name", "Rolls", "Tarts"]);
  await press("Close", "[role=dialog] button");
  // The help says what the words mean.
  await noDialog();
  await press("Help");
  await see("A relation links rows of two databases.");
  await key("Escape");
}, { width: 2200, ...MOUSE });
