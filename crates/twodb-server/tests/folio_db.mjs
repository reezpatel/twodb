// Databases of Folio: making one, every type of column, changing columns with what is lost, and the keyboard. Started by folio.rs.
import { browser } from "./browser.mjs";
import { CTRL, folioTools, MOUSE, SHIFT } from "./folio_tools.mjs";
import { dbTools } from "./folio_db_tools.mjs";

await browser(async (b) => {
  const t = dbTools(b, folioTools(b));
  const { run, until, see, same, press, key, write, fill, choose, call, untilSame, table, tableIs, put, twice, newColumn, columnMenu, noDialog, info, rows, click, cell, line, wait, toast, js } = t;
  await t.signUp();
  await b.open("/folio");
  await see("No page yet");

  // A new database begins with its name, and then its rows.
  await press("New database or from a template");
  await press("New database", "[role=menuitem]");
  await until("the title", `document.activeElement?.getAttribute("aria-label") === "Title"`);
  await write("Books");
  await key("Enter");
  const d = await t.pageId();
  await untilSame("it is in the menu", () => t.treeOf(), ["Books"]);
  await tableIs("no row", ["Name"], []);
  await press("New row", "[data-slot=data-grid] button");
  await write("Dune");
  await key("Enter");
  await untilSame("the first row", async () => (await rows(d)).map((r) => Object.values(r.cells)[0]?.Text), ["Dune"]);
  // Typing in the last line makes a row.
  await key("ArrowDown");
  await write("Emma");
  await key("Enter");
  await tableIs("two rows", ["Name"], ["Dune", "Emma"]);

  // Every type that can be made.
  await newColumn("Notes", "Text");
  await newColumn("Pages", "Number", async () => { await fill("Unit", "p"); });
  await newColumn("Read", "Check box");
  await newColumn("Bought", "Day");
  await newColumn("Meeting", "Day and time");
  await newColumn("Shelf", "Choice", async () => {
    for (const [i, name] of ["Left", "Right"].entries()) await press("Choice", "[role=dialog] button"), await fill(`Name of choice ${i + 1}`, name);
  });
  await newColumn("Tags", "Several choices");
  await newColumn("Who", "People");
  await newColumn("Site", "Link");
  await newColumn("Papers", "Files");
  await newColumn("Made", "Created at");
  await newColumn("Maker", "Created by");
  await newColumn("Changed", "Edited at");
  await newColumn("Changer", "Edited by");
  same("all types", (await info(d)).columns.map((c) => (typeof c.settings === "string" ? c.settings : Object.keys(c.settings)[0])).sort(), ["Checkbox", "Choice", "Choices", "CreatedAt", "CreatedBy", "Day", "EditedAt", "EditedBy", "Files", "Link", "Number", "People", "Text", "Time", "Title"]);
  // Those of other rows and calculated ones are offered too; folio_linked.mjs makes them.
  await press("New property");
  await press("Type", "[role=combobox]");
  await until("the types", `!!document.querySelector("[role=listbox]")`);
  same("types", (await run(`[...document.querySelectorAll("[role=option]")].map((o) => o.innerText.trim())`)).filter((n) => /relation|rollup|formula|sql/i.test(n)), ["Relation", "Rollup", "Formula"]);
  await key("Escape");
  await wait(150);
  await key("Escape");
  await noDialog();

  const raw = async (name, row = 0) => { const i = await info(d); return (await rows(d))[row]?.cells[i.columns.find((c) => c.name === name).id]; };
  await put("Dune", "Notes", "Sand");
  await untilSame("text", () => raw("Notes"), { Text: "Sand" });
  await put("Dune", "Pages", "612");
  await untilSame("number", () => raw("Pages"), { Number: 612 });
  // What is no number stays open and says so.
  await click("the cell", cell("Emma", "Pages"));
  await write("many");
  await key("Enter");
  await until("why not", `!!document.querySelector("[data-editing] [role=alert]")`);
  await key("Escape");
  same("nothing was saved", await raw("Pages", 1), undefined);
  await click("the box", `(${cell("Dune", "Read")}).querySelector("[data-toggle]")`);
  await untilSame("checkbox", () => raw("Read"), { Yes: true });
  const setField = (value) => run(`(() => { const f = document.activeElement; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(f, ${js(value)}); f.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await twice("Dune", "Bought");
  await until("a field for a day", `document.activeElement?.type === "date"`);
  await setField("2026-03-05");
  await key("Enter");
  await untilSame("day", () => raw("Bought"), { Text: "2026-03-05" });
  await twice("Dune", "Meeting");
  await until("a field for a time", `document.activeElement?.type === "datetime-local"`);
  await setField("2026-03-05T14:30");
  await key("Enter");
  await untilSame("time", async () => (await raw("Meeting"))?.Time, await run(`new Date(2026, 2, 5, 14, 30).getTime()`));
  await twice("Dune", "Shelf");
  await until("the choices", `!!document.querySelector("[role=listbox]")`);
  await press("Right", "[role=option]");
  await until("the list closing", `!document.querySelector("[role=listbox]")`);
  const shelf = (await info(d)).columns.find((c) => c.name === "Shelf");
  await untilSame("choice", () => raw("Shelf"), { Text: shelf.choices.find((c) => c.name === "Right").id });
  // A name that does not exist yet becomes a choice.
  await twice("Dune", "Tags");
  await until("the choices", `!!document.querySelector("[role=listbox]")`);
  await write("desert");
  await key("Enter");
  await untilSame("a new choice", async () => (await info(d)).columns.find((c) => c.name === "Tags").choices.map((c) => c.name), ["desert"]);
  await untilSame("is in the cell", async () => (await raw("Tags"))?.Many?.length, 1);
  await write("old");
  await key("Enter");
  await untilSame("both", async () => (await raw("Tags"))?.Many?.length, 2);
  await key("Escape");
  await noDialog();
  await twice("Dune", "Who");
  await press("Asha Rao", "[role=option]");
  await untilSame("people", async () => (await raw("Who"))?.Many?.length, 1);
  await key("Escape");
  await noDialog();
  await put("Dune", "Site", "example.org/dune");
  await untilSame("link", () => raw("Site"), { Text: "https://example.org/dune" });
  // A file goes to the storage and can be read again.
  await twice("Dune", "Papers");
  await until("the field for files", `!!document.querySelector('input[aria-label="Files for Papers"]')`);
  await run(`(() => { const f = document.querySelector('input[aria-label="Files for Papers"]'); const d = new DataTransfer(); d.items.add(new File(["spice"], "map.txt", { type: "text/plain" })); f.files = d.files; f.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await untilSame("a file", async () => (await raw("Papers"))?.Many?.length, 1);
  await until("its name", `[...document.querySelectorAll("[role=dialog] [data-slot=row], [role=dialog] li")].some((r) => r.innerText.includes("map.txt") && !r.innerText.includes("sent"))`);
  const file = (await raw("Papers")).Many[0];
  same("what is in it", await run(`fetch(${js((await call("folio.file.link", { id: file })).url ?? (await call("folio.file.link", { id: file })))}).then((r) => r.text())`), "spice");
  await key("Escape");
  await noDialog();
  await tableIs("everything is shown", ["Name", "Notes", "Pages", "Read", "Shelf", "Tags"], ["Dune | Sand | 612 p | x | Right | desert,old", "Emma |  |  | - |  | "].map((l) => l.replace("  | - ", "  | - ")));

  // The keyboard: arrows, Tab, Escape, marking, copying and pasting.
  await click("a cell", cell("Emma", "Notes"));
  await key("Enter");
  await write("Match");
  await key("Escape");
  await wait(200);
  same("Escape leaves it", await raw("Notes", 1), undefined);
  await write("Matches");
  await key("Tab");
  await write("474");
  await key("Tab", SHIFT);
  await untilSame("written with Tab", async () => [await raw("Notes", 1), await raw("Pages", 1)], [{ Text: "Matches" }, { Number: 474 }]);
  await click("a cell", cell("Dune", "Notes"));
  await key("ArrowRight", SHIFT);
  await key("ArrowDown", SHIFT);
  same("copied", await t.copied(), "Sand\t612\nMatches\t474");
  await click("a cell", cell("Dune", "Name"));
  // Three lines into two rows: the last one is new.
  await t.pasteInto("Dune 2\tWorms\t300\nPersuasion\tSea\t250\nIvanhoe\tKnights\t500\nNana\tParis\t1");
  await tableIs("pasted", ["Name", "Notes", "Pages"], ["Dune 2 | Worms | 300 p", "Persuasion | Sea | 250 p", "Ivanhoe | Knights | 500 p", "Nana | Paris | 1 p"]);
  await untilSame("and saved, in this order", async () => (await rows(d)).map((r) => Object.values(r.cells).map((c) => c.Text).find((x) => ["Dune 2", "Persuasion", "Ivanhoe", "Nana"].includes(x))), ["Dune 2", "Persuasion", "Ivanhoe", "Nana"]);
  await click("the box of a row", `(${line("Nana")}).querySelector("[role=checkbox]")`);
  await press("Move to trash", "[role=toolbar] button");
  await tableIs("three are left", ["Name"], ["Dune 2", "Persuasion", "Ivanhoe"]);
  // All or nothing.
  await click("a cell", cell("Dune 2", "Notes"));
  await t.pasteInto("x\tnot a number\ny\t2");
  await toast("Nothing was pasted");
  await tableIs("nothing changed", ["Name", "Notes", "Pages"], ["Dune 2 | Worms | 300 p", "Persuasion | Sea | 250 p", "Ivanhoe | Knights | 500 p"]);
  // Pressing the same cell once more would write in it.
  await click("another cell", cell("Ivanhoe", "Pages"));
  await click("a cell", cell("Dune 2", "Notes"));
  await key("ArrowDown", SHIFT);
  await key("Delete");
  await tableIs("emptied", ["Name", "Notes"], ["Dune 2 | ", "Persuasion | ", "Ivanhoe | Knights"]);
  await t.undo("2 cells emptied");
  await tableIs("and back", ["Name", "Notes"], ["Dune 2 | Worms", "Persuasion | Sea", "Ivanhoe | Knights"]);

  // Another type: first what is lost, with examples.
  await put("Dune 2", "Notes", "12");
  await untilSame("saved", () => raw("Notes"), { Text: "12" });
  await columnMenu("Notes", "Edit the property");
  await choose("Type", "Number");
  await press("Next");
  await see("3 of 4 values are not a number and will be empty.");
  await see("“Sea”");
  await see("Rows in the trash count too");
  // Meanwhile one more would be lost: it asks again.
  const notes = (await info(d)).columns.find((c) => c.name === "Notes").id;
  const [first] = await rows(d);
  await t.save(d, [], [{ id: first.id, place: null, cells: { [notes]: { from: { Text: "12" }, to: { Text: "twelve" } } } }]);
  await press("Change it anyway");
  await see("more would be lost now");
  await see("4 of 4 values are not a number");
  await press("Change it anyway");
  await noDialog();
  await untilSame("a number now", async () => [(await info(d)).columns.find((c) => c.name === "Notes").settings, (await rows(d)).filter((r) => r.cells[notes]).length], [{ Number: { decimals: 0, unit: "" } }, 0]);
  await put("Persuasion", "Notes", "7");
  await columnMenu("Notes", "Undo the change of type");
  await see("1 value was written since the change and will be lost.");
  await press("Undo", "[role=dialog] button");
  await noDialog();
  await tableIs("the old values are back", ["Name", "Notes"], ["Dune 2 | twelve", "Persuasion | Sea", "Ivanhoe | Knights"]);

  // Deleting a column, and bringing it back from the list.
  await columnMenu("Pages", "Delete");
  await see("4 values will be gone.");
  await press("Delete", "[role=dialog] button");
  await noDialog();
  await until("it is gone", `!document.querySelector('[aria-label="Pages, column"]')`);
  await press("More of this database");
  await press("Deleted properties", "[role=menuitem]");
  await press("Bring back Pages");
  await see("There is none.");
  await key("Escape");
  await noDialog();
  await tableIs("with its values", ["Name", "Pages"], ["Dune 2 | 300 p", "Persuasion | 250 p", "Ivanhoe | 500 p"]);

  // Choices: another name, another order, and one that goes away with a question.
  await columnMenu("Shelf", "Edit the property");
  await fill("Name of choice 1", "Upper left");
  await press("Move Right up");
  await press("Save", "[role=dialog] button");
  await noDialog();
  await untilSame("choices", async () => (await info(d)).columns.find((c) => c.name === "Shelf").choices.toSorted((a, b) => (a.place < b.place ? -1 : 1)).map((c) => c.name), ["Right", "Upper left"]);
  // Another name for a column.
  await columnMenu("Notes", "Edit the property");
  await fill("Name", "Remarks");
  await press("Save", "[role=dialog] button");
  await until("the new name", `!!document.querySelector('[aria-label="Remarks, column"]')`);
  await columnMenu("Remarks", "Move right");
  await until("another order", `(() => { const all = [...document.querySelectorAll("[data-slot=data-grid] [role=columnheader][data-column] button")].map((b) => b.getAttribute("aria-label")); return all.indexOf("Remarks, column") === all.indexOf("Pages, column") + 1; })()`);

  // Several rows at once, their trash, and back.
  await click("the box of a row", `(${line("Dune 2")}).querySelector("[role=checkbox]")`);
  await click("the box of a row", `(${line("Ivanhoe")}).querySelector("[role=checkbox]")`);
  await see("2 rows selected");
  await press("Set a property");
  await choose("Property", "Shelf");
  await choose("Value", "Upper left");
  await press("Set", "[role=dialog] button");
  await noDialog();
  await tableIs("both have it", ["Name", "Shelf"], ["Dune 2 | Upper left", "Persuasion | ", "Ivanhoe | Upper left"]);
  await press("Move to trash", "[role=toolbar] button");
  await tableIs("one is left", ["Name"], ["Persuasion"]);
  await press("More of this database");
  await press("Deleted rows", "[role=menuitem]");
  await press("Restore Ivanhoe");
  await until("one is left there", `!document.querySelector('[aria-label="Restore Ivanhoe"]') && !!document.querySelector('[aria-label="Restore Dune 2"]')`);
  await press("Delete Dune 2 for good");
  await press("Really delete Dune 2");
  // The rows below it move up.
  await until("it is gone", `!document.querySelector('[aria-label="Really delete Dune 2"]')`);
  await press("Delete Nana for good");
  await press("Really delete Nana");
  await see("No row is in the trash.");
  await key("Escape");
  await noDialog();
  await tableIs("back in its place", ["Name"], ["Persuasion", "Ivanhoe"]);

  // A row beside the table, with its properties and a text, and the same as a page.
  await click("Ivanhoe", cell("Ivanhoe", "Name"));
  await key("Enter", CTRL);
  await until("the row beside it", `/[?&]row=/.test(location.search) && document.querySelector('[aria-label="The open row"] [aria-label=Title]')?.value === "Ivanhoe"`);
  await until("its properties", `document.querySelector('[data-property="Remarks"] textarea')?.value === "Knights"`);
  await fill("Remarks", "Many knights", { leave: true });
  await tableIs("in the table too", ["Name", "Remarks"], ["Persuasion | Sea", "Ivanhoe | Many knights"]);
  await t.into(0);
  await write("A long story");
  await untilSame("its text", async () => t.saved(await run(`new URLSearchParams(location.search).get("row")`)), ["text:A long story"]);
  await press("Open the row as a page");
  await until("the page", `/\\/p\\//.test(location.pathname) && !new URLSearchParams(location.search).has("row") && document.querySelector("[aria-label=Title]")?.value === "Ivanhoe"`);
  await untilSame("the same text", () => t.shown(), ["A long story"]);
  same("where it is", await run(`document.querySelector("nav[aria-label] ol, nav ol")?.innerText.replaceAll("\\n", "").includes("Books")`), true);
  // The title of the page is the title of the row.
  await fill("Title", "Ivanhoe!");
  await untilSame("another title", async () => (await rows(d)).map((r) => Object.values(r.cells).find((c) => c.Text?.startsWith("Ivan"))?.Text).filter(Boolean), ["Ivanhoe!"]);

  // Properties of ordinary pages, which "All pages" shows as a table.
  const plain = await t.newPage("Plain page");
  await press("Add a property");
  await fill("Name", "Topic");
  await press("Add", "[role=dialog] button");
  await noDialog();
  await fill("Topic", "Trees", { leave: true });
  await press("All pages");
  await until("all pages", `/\\/all$/.test(location.pathname)`);
  await tableIs("the page is there", ["Name", "Topic"], ["Plain page | Trees"]);

  // A database in a text.
  await t.go(plain);
  await t.into(0);
  await write("/data");
  await press("Inline database", "[role=option]");
  await until("which one", `!!document.querySelector("[role=dialog] input")`);
  await write("Books");
  await click("Books", `[...document.querySelectorAll("[role=dialog] [role=option]")].find((o) => o.innerText.includes("Books") && !o.innerText.includes("New"))`);
  await tableIs("it is in the text", ["Name"], ["Persuasion", "Ivanhoe!"]);
  await put("Persuasion", "Name", "Persuasion!");
  await untilSame("and can be written in", async () => (await t.saved(plain)).filter((l) => l.startsWith("database")).length + (await rows(d)).filter((r) => Object.values(r.cells).some((c) => c.Text === "Persuasion!")).length, 2);

  // Templates of a database.
  await t.openDb(d);
  await press("More of this database");
  await press("Templates for rows", "[role=menuitem]");
  await press("New template");
  await until("the page of the template", `document.querySelector("[aria-label=Title]")?.value === "" && !!document.querySelector("[data-property=Remarks]")`);
  await fill("Title", "Novel");
  await fill("Remarks", "To read", { leave: true });
  await untilSame("the template", async () => (await info(d)).templates.map((x) => x.title), ["Novel"]);
  await t.openDb(d);
  await press("New from a template");
  await press("Novel", "[role=menuitem]");
  await tableIs("a row from it", ["Name", "Remarks"], ["Novel | To read", "Persuasion! | Sea", "Ivanhoe! | Many knights"]);

  // The message after a change undoes it at once, but asks if something was written since.
  await columnMenu("Pages", "Edit the property");
  await choose("Type", "Text");
  await press("Next");
  await see("2 values can be kept");
  await press("Change", "[role=dialog] button");
  await noDialog();
  await put("Novel", "Pages", "a few");
  await t.undo("has another type now");
  await see("1 value was written since the change");
  await press("Undo", "[role=dialog] button");
  await noDialog();
  await tableIs("numbers again", ["Name", "Pages"], ["Novel | ", "Persuasion! | 250 p", "Ivanhoe! | 500 p"]);

  // The page of a row has a history and can be copied; the copy is a row too.
  await click("Ivanhoe", cell("Ivanhoe!", "Name"));
  await key("Enter", CTRL);
  await press("Open the row as a page");
  await until("the page", `!location.search && document.querySelector("[aria-label=Title]")?.value === "Ivanhoe!"`);
  await press("Options of Ivanhoe!", "header button");
  await press("Make a copy", "[role=menuitem]");
  await untilSame("four rows", async () => (await rows(d)).length, 4);
  await untilSame("not in the menu", async () => (await t.treeOf()).filter((n) => n.startsWith("Ivan")), []);
  await press("Options of Ivanhoe!", "header button");
  await press("History", "[role=menuitem]");
  await see("Choose a version");

  // A page that goes into a database gets its properties. What does not exist there is named before.
  await t.openDb(d);
  await t.dragTo(await t.box(t.row("Plain page")), await t.box(t.row("Books")));
  await see("“Topic”");
  await press("Cancel", "[role=dialog] button");
  await noDialog();
  await wait(300);
  same("it stayed", await t.treeOf(), ["Books", "Plain page"]);
  await t.dragTo(await t.box(t.row("Plain page")), await t.box(t.row("Books")));
  await press("Move it anyway");
  await untilSame("now it is a row", async () => (await rows(d)).length, 5);
  await untilSame("and not in the menu", async () => (await t.treeOf()).includes("Plain page") && !(await run(`(${t.row("Plain page")})?.getAttribute("aria-level") === "2"`)), false);

  // A new page from "All pages" is one at the top of the menu.
  await press("All pages");
  await press("New", "[data-slot=view-tabs] button");
  await until("its name", `!!document.querySelector("[data-editing]")`);
  await write("From the table");
  await key("Enter");
  await untilSame("in the menu", async () => (await t.treeOf()).includes("From the table"), true);
  // A database in the trash is gone, and back with its rows.
  await t.menu("Books", "Move to trash");
  await untilSame("gone", async () => (await t.treeOf()).includes("Books"), false);
  await t.undo("is in the trash");
  await untilSame("back", async () => (await t.treeOf()).includes("Books"), true);
  same("with its rows", (await rows(d)).length, 5);
  // A copy of a database is one of its own.
  await t.menu("Books", "Make a copy");
  await until("the copy", `document.querySelectorAll('ul[aria-label="Pages"] > li [aria-label^="Books"]').length > 1`);
  await untilSame("it is ready", async () => (await call("folio.start")).pages.filter((p) => p.kind === "database" && !p.copying).length, 2);
  const copy = (await call("folio.start")).pages.find((p) => p.kind === "database" && p.id !== d);
  await t.openDb(copy.id);
  await untilSame("with its rows", async () => (await table(["Name"])).length, 5);
  // So wide that all columns are drawn.
}, { width: 3200, ...MOUSE });
