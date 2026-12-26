// Two people in one database of Folio. Started by folio.rs.
import { browser } from "./browser.mjs";
import { MOUSE, two } from "./folio_tools.mjs";
import { dbTools } from "./folio_db_tools.mjs";

await browser(async (b) => {
  const both = await two(b);
  const [asha, ben] = [dbTools(b, both.asha), dbTools(b, both.ben)];
  const d = await asha.made("Plan", { Note: "Text", Size: { Number: { decimals: 0, unit: "" } } }, ["One", "Two", "Three"], () => ({ Note: { Text: "old" } }));
  await asha.openDb(d.id);
  await ben.untilSame("in the menu of the other", () => ben.treeOf(), ["Plan"]);
  await ben.click("the database", `(${ben.row("Plan")}).querySelector("[data-row-open]")`);
  const start = ["One | old | ", "Two | old | ", "Three | old | "];
  await ben.tableIs("the same rows", ["Name", "Note", "Size"], start);

  // News come while somebody writes, and take nothing away.
  await asha.click("a cell", asha.cell("Two", "Note"));
  await asha.key("Enter");
  await asha.write(" and mine");
  await ben.put("One", "Size", "4");
  await asha.tableIs("the other row", ["Name", "Size"], ["One | 4", "Two | ", "Three | "]);
  asha.same("what is being written stays", await asha.run(`document.querySelector("[data-editing] textarea")?.value`), "old and mine");

  // Both in the same cell: nothing is lost, and Asha chooses.
  await ben.put("Two", "Note", "theirs");
  await ben.untilSame("saved", async () => (await asha.rows(d.id))[1].cells[d.ids.Note], { Text: "theirs" });
  await asha.wait(500);
  asha.same("still writing", await asha.run(`document.querySelector("[data-editing] textarea")?.value`), "old and mine");
  await asha.key("Enter");
  const asks = `document.querySelector("[data-slot=two-values]")?.innerText ?? ""`;
  await asha.until("both values", `(() => { const x = ${asks}; return x.includes("old and mine") && x.includes("theirs"); })()`);
  asha.same("nothing was replaced", (await asha.rows(d.id))[1].cells[d.ids.Note], { Text: "theirs" });
  await asha.look("folio-conflict");
  await asha.press("Keep yours");
  await ben.tableIs("the one that was chosen", ["Name", "Note"], ["One | old", "Two | old and mine", "Three | old"]);

  // The other way round: theirs stays.
  await asha.click("a cell", asha.cell("Three", "Note"));
  await asha.key("Enter");
  await asha.write("!");
  await ben.put("Three", "Note", "better");
  await ben.untilSame("saved", async () => (await asha.rows(d.id))[2].cells[d.ids.Note], { Text: "better" });
  await asha.key("Enter");
  await asha.until("both values", `(${asks}).includes("better")`);
  await asha.press("Keep theirs");
  await asha.until("the question is gone", `!document.querySelector("[data-slot=two-values]")`);
  await asha.tableIs("theirs", ["Name", "Note"], ["One | old", "Two | old and mine", "Three | better"]);

  // New columns, rows and views of the other appear by themselves, and what is deleted goes.
  await ben.newColumn("Color", "Text");
  await asha.until("the new column", `!!document.querySelector('[aria-label="Color, column"]')`);
  await ben.press("New row", "[data-slot=data-grid] button");
  await ben.write("Four");
  await ben.key("Enter");
  await asha.tableIs("the new row", ["Name"], ["One", "Two", "Three", "Four"]);
  await asha.click("its box", `(${asha.line("One")}).querySelector("[role=checkbox]")`);
  await asha.press("Move to trash", "[role=toolbar] button");
  await ben.tableIs("one less", ["Name"], ["Two", "Three", "Four"]);
  // Different cells of one row do not disturb each other.
  await Promise.all([asha.put("Two", "Size", "1"), ben.put("Two", "Color", "red")]);
  for (const w of [asha, ben]) await w.tableIs("both", ["Name", "Size", "Color"], ["Two | 1 | red", "Three |  | ", "Four |  | "]);

  // Without a connection what is written waits, and is saved as soon as there is one again.
  await asha.cdp("Network.enable");
  await asha.cdp("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await asha.put("Four", "Note", "later");
  await asha.tableIs("shown at once", ["Name", "Note"], ["Two | old and mine", "Three | better", "Four | later"]);
  await asha.wait(400);
  await asha.cdp("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await ben.tableIs("and arrives", ["Name", "Note"], ["Two | old and mine", "Three | better", "Four | later"]);
}, { width: 1440, ...MOUSE });
