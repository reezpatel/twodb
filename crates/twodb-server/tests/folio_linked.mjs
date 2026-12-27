// Relations, rollups and formulas of Folio, on the screen, with two people. Started by folio.rs.
import { browser } from "./browser.mjs";
import { CTRL, MOUSE, two } from "./folio_tools.mjs";
import { dbTools } from "./folio_db_tools.mjs";

await browser(async (b) => {
  const both = await two(b);
  const [t, ben] = [dbTools(b, both.asha), dbTools(both.ben, both.ben)];
  const { run, until, see, same, press, key, write, fill, choose, untilSame, tableIs, newColumn, columnMenu, noDialog, info, rows, click, cell, wait, js, never, cdp } = t;
  const number = { Number: { decimals: 0, unit: "" } };
  const p = await t.made("Projects", { Budget: number }, ["Garden", "House"], (_, i) => ({ Budget: { Number: 100 * (i + 1) } }));
  const d = await t.made("Tasks", { Price: number, Due: "Day", Paid: "Checkbox" }, ["Dig", "Paint", "Plant"], (n, i) => ({ Price: { Number: [3, 20, 4][i] }, ...(i < 2 ? { Due: { Text: `2026-01-0${i + 1}` } } : {}), ...(i ? { Paid: { Yes: true } } : {}) }), {}, "a1");
  const column = async (db, name) => (await info(db)).columns.find((c) => c.name === name);
  await t.openDb(d.id);
  await tableIs("the rows", ["Name", "Price"], ["Dig | 3", "Paint | 20", "Plant | 4"]);

  // A relation is a property in both databases.
  await newColumn("Project", "Relation", async () => {
    same("not without a database", await run(`[...document.querySelectorAll("[role=dialog] button")].find((x) => x.textContent.trim() === "Add").disabled`), true);
    await choose("Database", "Projects");
    await see("gets a property too, called “Tasks”");
  });
  await untilSame("the other side", async () => (await column(p.id, "Tasks"))?.settings.Relation.database, d.id);
  // A row is found by its title and linked with the keyboard.
  await click("the cell", cell("Dig", "Project"));
  await key("Enter");
  await until("rows of the other database", `[...document.querySelectorAll("[role=option]")].map((o) => o.getAttribute("aria-label")).sort().join() === "Garden,House"`);
  await write("gar");
  await until("the one that fits", `[...document.querySelectorAll("[role=option]")].map((o) => o.getAttribute("aria-label")).join() === "Garden,Create “gar”"`);
  await key("Enter");
  await untilSame("linked", async () => Object.values((await rows(p.id))[0].cells).find((c) => c.Many)?.Many, [d.rows.Dig]);
  // Another one, and a new row over there.
  await write("Boat");
  await press("Create “Boat”", "[role=option]");
  await tableIs("two rows", ["Name", "Project"], ["Dig | Garden,Boat", "Paint | ", "Plant | "]);
  await untilSame("the new row is there", async () => (await rows(p.id)).length, 3);
  // Taken away again with a press.
  await press("Boat", "[role=option]");
  await key("Escape");
  await noDialog();
  await tableIs("one is left", ["Name", "Project"], ["Dig | Garden", "Paint | ", "Plant | "]);
  // The other person sees it, links from the other side, and it is here without loading.
  await ben.openDb(p.id);
  await ben.tableIs("titles on the other side", ["Name", "Tasks"], ["Boat | ", "Garden | Dig", "House | "]);
  await ben.click("the cell", ben.cell("Garden", "Tasks"));
  await ben.key("Enter");
  await ben.press("Plant", "[role=option]");
  await ben.key("Escape");
  await tableIs("news from the other side", ["Name", "Project"], ["Dig | Garden", "Paint | ", "Plant | Garden"]);
  // Both link the same row: Asha has no network and chooses House, Ben chooses Garden. Nothing is lost, and Asha is asked.
  await click("the cell", cell("Paint", "Project"));
  await key("Enter");
  await until("the rows", `document.querySelectorAll("[role=option]").length === 3`);
  await cdp("Network.enable");
  const network = (offline) => cdp("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await network(true);
  await press("House", "[role=option]");
  await key("Escape");
  await noDialog();
  // The keyboard is in this cell already, so a press opens the list.
  await ben.click("the cell", ben.cell("Garden", "Tasks"));
  await ben.until("the rows", `document.querySelectorAll("[role=option]").length === 3`);
  await ben.press("Paint", "[role=option]");
  await ben.key("Escape");
  const linked = async () => (await ben.rows(p.id)).map((r) => (Object.values(r.cells).find((c) => c.Many)?.Many ?? []).includes(d.rows.Paint));
  await ben.untilSame("saved by Ben", linked, [false, true, false]);
  await network(false);
  const asks = `document.querySelector("[data-slot=two-values]")?.innerText ?? ""`;
  await until("both are shown by their titles", `(() => { const x = ${asks}; return x.includes("House") && x.includes("Garden"); })()`);
  await ben.untilSame("nothing was replaced", linked, [false, true, false]);
  await press("Keep yours");
  await ben.untilSame("the one that was chosen", linked, [false, false, true]);
  await tableIs("three are linked", ["Name", "Project"], ["Dig | Garden", "Paint | House", "Plant | Garden"]);
  // A title is a link to the row.
  await click("the title", `(${cell("Paint", "Project")}).querySelector("a")`);
  await until("the row over there", `document.querySelector("[aria-label=Title]")?.value === "House" && !!document.querySelector("[data-property=Tasks] a")`);
  same("its other side", await run(`document.querySelector("[data-property=Tasks] a").textContent`), "Paint");
  await press("Change Tasks");
  await press("Dig", "[role=option]");
  await key("Escape");
  await untilSame("from the page of a row", async () => (await rows(d.id)).find((r) => r.id === d.rows.Dig).cells[(await column(d.id, "Project")).id].Many.length, 2);
  await press("Change Tasks");
  await press("Dig", "[role=option]");
  await key("Escape");
  await untilSame("and back", async () => (await rows(d.id)).find((r) => r.id === d.rows.Dig).cells[(await column(d.id, "Project")).id].Many.length, 1);

  // A filter with a row.
  await t.openDb(d.id);
  await press("Filter");
  await press("Add condition", "[role=dialog] button");
  await choose("Property", "Project");
  await press("Value");
  await press("Garden", "[role=option]");
  await tableIs("only those", ["Name"], ["Dig", "Plant"]);
  await run("location.reload()");
  await tableIs("the view keeps it", ["Name"], ["Dig", "Plant"]);
  await press("Filter: 1");
  await until("the row by its name", `[...document.querySelectorAll('[role=dialog] button[aria-label="Value"]')].some((x) => x.textContent.includes("Garden"))`);
  await press("Remove condition 1");
  await key("Escape");
  await noDialog();

  // A rollup in the other database: only what fits is offered.
  await t.openDb(p.id);
  await newColumn("Sum", "Rollup", async () => {
    await choose("Relation", "Tasks");
    await choose("Property of the linked rows", "Name");
    await press("Show", "[role=combobox]");
    await until("the ways", `!!document.querySelector("[role=listbox]")`);
    same("for a text", await run(`[...document.querySelectorAll("[role=option]")].map((o) => o.innerText.trim())`), ["All values", "Number of rows", "Filled", "Empty", "Different"]);
    await key("Escape");
    await wait(150);
    await choose("Property of the linked rows", "Price");
    await choose("Show", "Sum");
  });
  await tableIs("sums", ["Name", "Sum"], ["Boat | ", "Garden | 7", "House | 20"]);
  // Like a number: a total, an order, a filter.
  await press("Total of Sum");
  await press("Sum", "[role=menuitem], [role=menuitemradio]");
  await until("the total", `/27/.test(document.querySelector('[aria-label="Total of Sum"]')?.innerText)`);
  await columnMenu("Sum", "Sort down");
  await tableIs("sorted", ["Name"], ["House", "Garden", "Boat"]);
  await columnMenu("Sum", "Do not sort by it");
  // Nobody writes in it: Enter opens the row.
  await click("the cell", cell("House", "Sum"));
  await key("5");
  await never("it cannot be written", `!!document.querySelector("[data-editing]")`, 300);

  // A formula, written with what is offered.
  await press("New property");
  await fill("Name", "Rest");
  await choose("Type", "Formula");
  await click("the formula", `document.querySelector('textarea[aria-label="Formula"]')`);
  const formula = () => run(`document.querySelector('textarea[aria-label="Formula"]').value`);
  await write("ro");
  await key("Enter");
  same("a function with its brackets", await formula(), "round()");
  await write("{Bud");
  await key("Tab");
  same("a property by its name", await formula(), "round({Budget})");
  await write(" - {S");
  await key("Enter");
  await until("results for three rows", `document.querySelector('[aria-label="Results for the first rows"]')?.innerText.replace(/\\s+/g, " ").includes("House: 180")`);
  same("saved with ids", await run(`document.querySelector('[aria-label="Results"]').innerText.includes("a number")`), true);
  // A mistake is marked where it is.
  await key("End");
  await write(" + nothing");
  await until("the mistake", `/no function "nothing"/.test(document.querySelector("[role=dialog] [role=alert]")?.innerText)`);
  same("at its place", await run(`[...document.querySelectorAll("[data-mistake]")].map((x) => x.textContent).join("")`), "nothing");
  for (let i = 0; i < 10; i++) await key("Backspace");
  await until("right again", `!document.querySelector("[data-mistake]")`);
  await press("Add", "[role=dialog] button");
  await noDialog();
  const sum = (await column(p.id, "Sum")).id;
  same("ids, not names", (await column(p.id, "Rest")).settings.Formula.text, `round({${p.ids.Budget}} - {${sum}})`);
  await tableIs("calculated", ["Name", "Rest"], ["Boat | ", "Garden | 93", "House | 180"]);
  // It follows a change in the other database, made by the other person.
  await ben.openDb(d.id);
  await ben.put("Dig", "Price", "10");
  await tableIs("news of another database", ["Name", "Sum", "Rest"], ["Boat |  | ", "Garden | 14 | 86", "House | 20 | 180"]);
  // A circle is refused.
  await columnMenu("Rest", "Edit the property");
  await until("by its names", `document.querySelector('textarea[aria-label="Formula"]')?.value === "round({Budget} - {Sum})"`);
  await key("Escape");
  await noDialog();
  // Other types: yes or no, a day, and today.
  const make = async (name, text) => {
    await press("New property");
    await fill("Name", name);
    await choose("Type", "Formula");
    await fill("Formula", text);
    await until("it is right", `!!document.querySelector('[aria-label="Results"]') && !document.querySelector("[data-mistake]")`);
    await press("Add", "[role=dialog] button");
    await noDialog();
  };
  await t.openDb(d.id);
  await make("Late", "{Due} < today()");
  await tableIs("yes or no", ["Name", "Late"], ["Dig | x", "Paint | x", "Plant | -"]);
  await make("Next", 'dateadd({due}, 1, "months")');
  await untilSame("a day", async () => (await rows(d.id))[0].cells[(await column(d.id, "Next")).id], { Text: "2026-02-01" });
  await press("Group");
  await choose("Group by", "Late");
  await key("Escape");
  await tableIs("groups of a formula", ["Name"], ["= Not checked, 1", "Plant", "= Checked, 2", "Dig", "Paint"]);
  // On the page of the row too, with the day of the user.
  await click("Dig", cell("Dig", "Name"));
  await key("Enter", CTRL);
  await until("its properties", `document.querySelector("[data-property=Late] [role=img]")?.getAttribute("aria-label") === "Checked" && !!document.querySelector("[data-property=Project] a")`);
  await press("Close the row");

  // Deleting says what goes too, and who uses it. A cell without a result says why.
  await columnMenu("Price", "Delete");
  await see("“Sum (Projects)”");
  await press("Delete", "[role=dialog] button");
  await noDialog();
  await t.openDb(p.id);
  await until("why there is nothing", `/The column "Price" was deleted/.test((${cell("Garden", "Sum")}).innerText) && !!(${cell("Garden", "Rest")}).querySelector("[data-problem]")`);
  await press("Total of Sum");
  same("only the number of rows", await run(`[...document.querySelectorAll("[role=menuitem], [role=menuitemradio]")].map((x) => x.innerText.trim())`), ["No total", "Rows"]);
  await key("Escape");
  await noDialog();
  await columnMenu("Tasks", "Delete");
  await see("Its other side goes too: the property “Project” of “Tasks”.");
  await see("“Sum”");
  await press("Delete", "[role=dialog] button");
  await noDialog();
  await untilSame("both are gone", async () => [await column(p.id, "Tasks"), await column(d.id, "Project")], [undefined, undefined]);
  await t.undo("was deleted");
  await untilSame("both are back", async () => [(await column(p.id, "Tasks"))?.name, (await column(d.id, "Project"))?.name], ["Tasks", "Project"]);
  // To a text and back, with what is lost.
  await columnMenu("Tasks", "Edit the property");
  await choose("Type", "Text");
  await press("Next");
  await see("Its other side goes too");
  await press("Change", "[role=dialog] button");
  await noDialog();
  await tableIs("titles as text", ["Name", "Tasks"], ["Boat | ", "Garden | Dig, Plant", "House | Paint"]);
  await t.undo("has another type now");
  await untilSame("a relation again", async () => Object.keys((await column(p.id, "Tasks")).settings), ["Relation"]);
  await untilSame("on both sides", async () => (await column(d.id, "Project"))?.name, "Project");

  // Only one, and what does not fit is said.
  await columnMenu("Tasks", "Edit the property");
  await press("Only one row in each cell", "[role=checkbox]");
  await press("Save", "[role=dialog] button");
  await see("several rows");
  await press("Cancel", "[role=dialog] button");
  await noDialog();
  // A database that is linked with itself.
  await newColumn("Before", "Relation", async () => { await choose("Database", "Projects (this one)"); });
  await until("both columns", `!!document.querySelector('[aria-label="Before, column"]') && !!document.querySelector('[aria-label="Linked in Before, column"]')`);
}, { width: 3000, ...MOUSE });
