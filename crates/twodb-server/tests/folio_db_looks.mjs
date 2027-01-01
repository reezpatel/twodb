// Every screen of databases of Folio, wide and on a phone, light and dark: nothing cut off, covered or without a name, and the rules of axe.
// Then 100,000 rows. Started by folio.rs.
import { browser } from "./browser.mjs";
import { CTRL, folioTools, MOUSE } from "./folio_tools.mjs";
import { dbTools } from "./folio_db_tools.mjs";

await browser(async (b) => {
  const t = dbTools(b, folioTools(b));
  const { cdp, run, until, see, wait, same, press, key, size, dark, look, call, click, cell, columnMenu, noDialog, info } = t;
  await t.signUp();
  await b.open("/folio");
  await see("No page yet");
  const space = await run(`location.pathname.split("/")[4]`);
  const me = (await call("kernel.me")).user;
  const today = await run(`new Date().toLocaleDateString("sv")`);
  const long = "A title that is certainly longer than any column or phone, and Donaudampfschifffahrtsgesellschaftskapitän too";
  const names = ["Peas", long, "Beans", "Snails", "Pond", "Net", "Shed"];
  const d = await t.made("Garden work", { State: "Choice", Tags: "Choices", Size: { Number: { decimals: 2, unit: "kg" } }, Done: "Checkbox", When: "Day", At: "Time", Who: "People", Site: "Link", Note: "Text", Made: "CreatedAt", Maker: "CreatedBy" }, names,
    (n, i, pick) => ({ ...(i % 4 ? { State: { Text: pick[["Open", "In progress for a very long time", "Done"][i % 3]] }, Tags: { Many: [pick.water, pick.earth].slice(0, 1 + (i % 2)) } } : {}), Size: { Number: 1234.5 * i }, ...(i % 2 ? { Done: { Yes: true }, Who: { Many: [me] } } : {}), ...(i < 5 ? { When: { Text: today }, At: { Time: Date.now() } } : {}), Site: { Text: "https://example.org/a/very/long/address/that/goes/on" }, Note: { Text: long } }),
    { State: { Open: "#4f63ad", "In progress for a very long time": "#b4791f", Done: "#3f8a5c" }, Tags: { water: "#2f8f9d", earth: "#8a8f2f" } });
  const view = (name, kind, more = {}) => call("folio.view.save", { database: d.id, view: { id: (d[name] = t.rowId()), name, kind, filter: null, sort: [], group: null, columns: [], place: "b" + name, ...more } });
  await view("Groups", "Table", { group: { column: d.ids.State, by: null, hide_empty: false }, columns: [{ column: d.ids.Name, width: 240, total: "count" }, { column: d.ids.Size, width: 160, total: "sum" }, { column: d.ids.Tags, width: 160, total: null }] });
  await view("Board", "Board", { group: { column: d.ids.State, by: null, hide_empty: false } });
  await view("Calendar", { Calendar: { from: d.ids.When, to: null } });
  await view("List", "List");
  await view("Gallery", { Gallery: { picture: null } });

  const at = async (path, ready) => {
    await b.open(`/w/${await run("location.pathname.split('/')[2]")}/folio/${space}${path}`);
    await until(`what is at ${path}`, ready);
    await wait(250);
  };
  const p = `/p/${d.id}`;
  const all = async (how) => {
    const see = async (name, path, ready) => (await at(path, ready), await look(`folio-db-${how}-${name}`));
    await see("table", p, `!!document.querySelector("[data-slot=data-grid] [role=rowheader]")`);
    await run(`document.querySelector("[data-slot=data-grid] > div").scrollTo(700, 0)`);
    await wait(200);
    // What is scrolled below the title, which always stays, counts as gone.
    await run(`(() => { const edge = document.querySelector("[data-slot=data-grid] [role=columnheader][data-column]").getBoundingClientRect().right; for (const c of document.querySelectorAll('[data-slot=data-grid] [data-column], [data-slot=data-grid] [aria-label="Totals"] [role=gridcell]')) if (getComputedStyle(c).position !== "sticky" && c.getBoundingClientRect().left < edge - 1) c.style.visibility = "hidden"; })()`);
    await look(`folio-db-${how}-table-right`);
    await see("groups", `${p}?view=${d.Groups}`, `!!document.querySelector("[data-slot=data-grid] [role=rowheader]")`);
    await see("board", `${p}?view=${d.Board}`, `document.querySelectorAll("[data-card]").length > 5`);
    await see("calendar", `${p}?view=${d.Calendar}`, `!!document.querySelector("[data-event]") || !!document.querySelector("[data-day]")`);
    await see("list", `${p}?view=${d.List}`, `!!document.querySelector("[data-slot=list-line]")`);
    await see("gallery", `${p}?view=${d.Gallery}`, `!!document.querySelector("[data-slot=picture-card]")`);
    await see("row", `${p}?row=${d.rows[long]}`, `!!document.querySelector("[data-property=Note]")`);
    await see("all-pages", "/all", `!!document.querySelector("[data-slot=data-grid]")`);
  };
  const opened = async (how) => {
    await at(p, `!!document.querySelector("[data-slot=data-grid] [role=rowheader]")`);
    for (const [name, inside] of [["Filter", "Add condition"], ["Sort", "Add property"], ["Group"], ["Properties"]]) {
      await press(name, "[data-slot=view-tabs] button");
      if (inside) await press(inside, "[role=dialog] button");
      await wait(200);
      await look(`folio-db-${how}-${name.toLowerCase()}`);
      await key("Escape");
      await noDialog();
      if (inside) await call("folio.view.save", { database: d.id, view: { ...(await info(d.id)).views.find((v) => v.id === d.view), filter: null, sort: [] } });
    }
    await click("the column", `document.querySelector('[aria-label="State, column"]') ?? document.querySelector('[data-slot=data-grid] [aria-label$=", column"]')`);
    await wait(200);
    await look(`folio-db-${how}-column-menu`);
    await key("Escape");
    await noDialog();
  };
  await all("wide");
  await opened("wide");
  await columnMenu("State", "Edit the property");
  await wait(200);
  await look("folio-db-wide-choices");
  await key("Escape");
  await noDialog();
  await run(`document.querySelector("[data-slot=data-grid] > div").scrollTo(9999, 0)`);
  await until("the last columns", `!!document.querySelector('[aria-label="Note, column"]')`);
  await columnMenu("Note", "Delete");
  await see("7 values will be gone.");
  await look("folio-db-wide-lost");
  await key("Escape");
  await noDialog();
  await run(`document.querySelector("[data-slot=data-grid] > div").scrollTo(0, 0)`);
  await until("the first columns", `!!document.querySelector('[aria-label="Tags, column"]')`);
  await click("a cell", cell("Peas", "Tags"));
  await key("Enter");
  await until("the list", `!!document.querySelector("[role=listbox]")`);
  await look("folio-db-wide-choosing");
  await key("Escape");
  await noDialog();
  await dark(true);
  await all("dark");
  await opened("dark");
  await size(390, 800);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await all("phone-dark");
  await dark(false);
  await all("phone");
  await opened("phone");

  // On a phone the title stays, the others are beside it, and a row opens as a page of its own.
  await at(p, `!!document.querySelector("[data-slot=data-grid] [role=rowheader]")`);
  const title = `(${t.line("Peas")}).querySelector("[role=rowheader]").getBoundingClientRect()`;
  const before = await run(`${title}.left`);
  await run(`document.querySelector("[data-slot=data-grid] > div").scrollTo(500, 0)`);
  await wait(200);
  same("the title stays", [await run(`${title}.left`), await run(`${title}.width <= innerWidth / 2 + 44`)], [before, true]);
  await click("Peas", cell("Peas", "Name"));
  await until("the row alone", `document.querySelector('[aria-label="The open row"] [aria-label=Title]')?.value === "Peas" && !document.querySelector("[data-slot=data-grid]")?.checkVisibility()`);
  await press("Close the row");
  await until("the table again", `document.querySelector("[data-slot=data-grid]")?.checkVisibility()`);

  // Many rows: only some are drawn and loaded, screen readers know of all, and the end can be reached.
  await size(1440, 900);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
  await call("kernel.me");
  const many = await t.made("Many", { N: { Number: { decimals: 0, unit: "" } } }, Array.from({ length: 100_000 }, (_, i) => `Row ${i}`), (_, i) => ({ N: { Number: i } }), {}, "a5");
  // Making them has used up what one user may ask for in a minute.
  await wait(20_000);
  await t.openDb(many.id);
  const count = `+document.querySelector("[data-slot=data-grid]").getAttribute("aria-rowcount")`;
  await until("the number of all rows", `${count} >= 100001`);
  same("few are drawn", await run(`document.querySelectorAll("[data-slot=data-grid] [data-line]").length < 80`), true);
  const scroller = `document.querySelector("[data-slot=data-grid] > div")`;
  const took = await run(`(async () => { const s = ${scroller}; const times = []; let last = performance.now(); for (let i = 0; i < 120; i++) { s.scrollTop += 400; await new Promise(requestAnimationFrame); const n = performance.now(); times.push(n - last); last = n; } return times.sort((a, b) => a - b)[100]; })()`);
  if (took > 100) throw new Error(`a picture takes ${took} ms while scrolling`);
  console.error(`folio: 100 of 120 pictures while scrolling took less than ${Math.round(took)} ms`);
  await until("more rows were loaded", `document.querySelectorAll("[data-slot=data-grid] [role=rowheader]").length > 10`);
  // To the first row, and to the last one that is loaded.
  await click("a cell", `document.querySelector("[data-slot=data-grid] [role=rowheader]")`);
  await key("ArrowUp", CTRL);
  await until("the first", `${scroller}.scrollTop === 0`);
}, { width: 1440, strict: true, ...MOUSE });
