// The screens of relations, rollups, formulas, queries, templates, exports and the help: wide and on a phone, light and dark. Nothing cut
// off, covered or without a name, and the rules of axe. Started by folio.rs.
import { browser } from "./browser.mjs";
import { folioTools, MOUSE } from "./folio_tools.mjs";
import { dbTools } from "./folio_db_tools.mjs";

await browser(async (b) => {
  const t = dbTools(b, folioTools(b));
  const { cdp, run, until, see, same, wait, press, key, fill, choose, size, dark, look, call, click, cell, columnMenu, noDialog, info, rowId } = t;
  await t.signUp();
  await b.open("/folio");
  await see("No page yet");
  const space = await run(`location.pathname.split("/")[4]`);
  const long = "A title that is certainly longer than any column or phone, and Donaudampfschifffahrtsgesellschaftskapitän too";
  const number = { Number: { decimals: 2, unit: "€" } };
  const shops = await t.made("Shops with a rather long name for a database", {}, ["Market", long, "Station"]);
  const d = await t.made("Orders", { Price: number, Due: "Day" }, ["Rolls", long, "Pies", "Tarts"], (_, i) => ({ Price: { Number: 1234.5 * i }, ...(i ? { Due: { Text: `2026-01-0${i}` } } : {}) }), {}, "a1");
  const column = async (db, name, settings) => { const id = rowId(); await call("folio.column.add", { database: db, column: { id, name, settings, place: "b9" + name[0] } }); return id; };
  const other = rowId();
  const shop = await column(d.id, "Shop", { Relation: { database: shops.id, other, one: false } });
  const link = (row, ids) => call("folio.row.save", { database: d.id, add: [], edit: [{ id: row, place: null, cells: { [shop]: { from: null, to: { Many: ids } } } }], today: "2026-12-26 Europe/Berlin" });
  await link(d.rows.Rolls, [shops.rows.Market, shops.rows[long]]);
  await link(d.rows[long], Object.values(shops.rows));
  const sum = await column(shops.id, "Total", { Rollup: { relation: other, column: d.ids.Price, how: "sum" } });
  await column(shops.id, "Whole", { Formula: { text: `round({${sum}} * 1.19)` } });
  // This one says why it has no result.
  const gone = await column(d.id, "Gone", number);
  await column(d.id, "Broken", { Formula: { text: `{${gone}} + 1` } });
  await call("folio.column.delete", { id: gone, agreed: 0 });
  const page = rowId();
  const block = (kind, content, n) => ({ Add: { block: { id: rowId(), kind, depth: 0, content, place: "b0" + n, version: 0, edited_by: "01MAJF00000000000000000000" } } });
  const text = (x) => ({ text: [{ text: x }] });
  await call("folio.page.create", { id: page, parent: null, title: "Report", icon: "", place: "a5" });
  const names = [(await info(shops.id)).sql_name, (await info(d.id)).sql_name];
  const answer = await call("folio.page.write", { page, groups: [[
    block("text", text("What was sold."), 0),
    block("sql", { sql: `SELECT name, total, whole, name AS again, name AS once_more FROM ${names[0]}`, title: "Sold in each shop, with a title that does not fit on a phone at all" }, 1),
    block("sql", { sql: `SELECT missing FROM ${names[0]}`, title: "" }, 2),
    block("sql", { sql: "", title: "Not written yet" }, 3),
  ]] });
  same("written", !!answer[0].Saved, true);
  const template = rowId();
  await call("folio.page.create", { id: template, parent: null, title: "Notes of {{me}}", icon: "", place: "a6" });
  await call("folio.page.change", { id: template, template: true });

  const at = async (path, ready) => {
    await b.open(`/w/${await run("location.pathname.split('/')[2]")}/folio/${space}${path}`);
    await until(`what is at ${path}`, ready);
    await wait(250);
  };
  const close = async () => {
    for (let i = 0; i < 4 && (await run(`!!document.querySelector("[role=dialog], [role=menu], [role=listbox]")`)); i++) await key("Escape"), await wait(200);
    await noDialog();
  };
  const GRID = `!!document.querySelector("[data-slot=data-grid] [role=rowheader]")`;
  const all = async (how) => {
    const name = (x) => look(`folio-more-${how}-${x}`);
    // Cells and the page of a row.
    await at(`/p/${d.id}`, GRID);
    if (how.startsWith("wide")) await until("links, and one without a result", `!!document.querySelector("[data-slot=data-grid] a") && !!document.querySelector("[data-problem]")`), await name("cells");
    await at(`/p/${d.id}?row=${d.rows[long]}`, `!!document.querySelector("[data-property=Shop] a") && !!document.querySelector("[data-property=Broken] [data-problem]")`);
    await name("row");
    await press("Change Shop");
    await until("the rows over there", `document.querySelectorAll("[role=option]").length === 3`);
    await wait(200);
    await name("choosing");
    await close();
    // The dialogs of properties.
    await at(`/p/${d.id}`, GRID);
    await run(`document.querySelector("[data-slot=data-grid] > div").scrollTo(9999, 0)`);
    await press("New property");
    for (const type of ["Relation", "Rollup", "Formula"]) {
      await choose("Type", type);
      if (type === "Relation") await choose("Database", "Shops with a rather long name for a database");
      if (type === "Rollup") await choose("Relation", "Shop"), await choose("Property of the linked rows", "Total");
      if (type === "Formula") {
        await click("the formula", `document.querySelector('textarea[aria-label="Formula"]')`);
        await t.write("rou");
        await until("functions", `document.querySelectorAll("[role=option]").length > 0`);
        await wait(200);
        await name("formula-list");
        await fill("Formula", "round({Price} * 1.19");
        await until("the mistake", `!!document.querySelector("[role=dialog] [role=alert]")`);
        await name("formula-mistake");
        await fill("Formula", "round({Price} * 1.19)");
        await until("results", `!!document.querySelector('[aria-label="Results for the first rows"] li')`);
      }
      await wait(200);
      await name(type.toLowerCase());
    }
    await close();
    // Queries on a page, and the dialog of one.
    await at(`/p/${page}`, `!!document.querySelector("[data-slot=result-table] tbody tr") && !!document.querySelector("[data-slot=page-editor] [data-slot=alert]")`);
    await name("queries");
    await press("Edit the query");
    await choose("Names of", "Orders");
    await until("the names", `!!document.querySelector('[aria-label="Names in SQL"] button')`);
    await press("Run", "[role=dialog] button");
    await until("the result", `!!document.querySelector("[role=dialog] [data-slot=result-table] tbody tr")`);
    await wait(200);
    await name("query");
    await close();
    await click("the menu of the page", `[...document.querySelectorAll('[aria-label="Options of Report"]')].filter((x) => x.checkVisibility()).at(-1)`);
    await press("Export", "[role=menuitem]");
    await until("the export", `!!document.querySelector("[role=dialog]")`);
    await wait(200);
    await name("export");
    await press("Export", "[role=dialog] button");
    await key("Escape");
    await noDialog();
    await until("the line about it", `/is ready/.test(document.querySelector("[data-slot=banner]")?.innerText)`);
    await name("export-line");
    await press("Open the export of Report");
    await until("it is ready", `/is ready/.test(document.querySelector("[role=dialog]")?.innerText)`);
    await wait(200);
    await name("exported");
    await close();
    await at(`/p/${template}`, `document.body.innerText.includes("This is a template")`);
    await name("template");
  };
  const help = async (how) => {
    await click("Help", `[...document.querySelectorAll("button, a")].find((x) => (x.getAttribute("aria-label") ?? x.textContent).trim() === "Help" && x.checkVisibility())`);
    await until("the help", `/shortcut|Shortcut|keys|Keys/.test(document.querySelector("[role=dialog]")?.innerText)`);
    await wait(200);
    await look(`folio-more-${how}-help`);
    await close();
  };
  await all("wide");
  await help("wide");
  await dark(true);
  await all("wide-dark");
  await help("wide-dark");
  await size(390, 800);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await all("phone-dark");
  await dark(false);
  await all("phone");
  await at("", `[...document.querySelectorAll("button, a")].some((x) => (x.getAttribute("aria-label") ?? x.textContent).trim() === "Help" && x.checkVisibility())`);
  await help("phone");
  console.error("AXE reached the end of more looks");
}, { width: 2000, ...MOUSE });
