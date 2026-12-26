// The views of a database: filters, search, order, groups, totals, and table, board, calendar, list and gallery. Started by folio.rs.
import { browser } from "./browser.mjs";
import { CTRL, folioTools, MOUSE, SHIFT } from "./folio_tools.mjs";
import { dbTools } from "./folio_db_tools.mjs";

await browser(async (b) => {
  const t = dbTools(b, folioTools(b));
  const { run, until, see, same, press, key, write, fill, choose, untilSame, tableIs, columnMenu, noDialog, info, rows, click, cell, line, wait, js, dragTo, box } = t;
  await t.signUp();
  await b.open("/folio");
  await see("No page yet");
  // All around the 15th, so every row is in the month that is shown.
  const now = await run(`new Date().toLocaleDateString("sv")`);
  const month = now.slice(0, 7);
  const day = (n) => `${month}-${String(n).padStart(2, "0")}`;
  const work = { Dig: [3, "Open", "Asha", 10], Buy: [1, "Done", "", 12], Plant: [2, "Open", "", 15], Water: [5, "", "", null], Paint: [8, "Done", "Asha", 12] };
  const me = (await t.call("kernel.me")).user;
  const d = await t.made("Work", { Size: { Number: { decimals: 0, unit: "h" } }, State: "Choice", Who: "People", When: "Day", Until: "Day", Note: "Text" }, Object.keys(work),
    (n, _, pick) => ({ Size: { Number: work[n][0] }, ...(work[n][1] ? { State: { Text: pick[work[n][1]] } } : {}), ...(work[n][2] ? { Who: { Many: [me] } } : {}), ...(work[n][3] ? { When: { Text: day(work[n][3]) } } : {}) }),
    { State: { Open: "#4f63ad", Done: "#3f8a5c", Later: "#b4791f" } });
  await t.openDb(d.id);
  await tableIs("all rows", ["Name", "Size", "State"], ["Dig | 3 h | Open", "Buy | 1 h | Done", "Plant | 2 h | Open", "Water | 5 h | ", "Paint | 8 h | Done"]);
  const saved = async (n = 0) => (await info(d.id)).views.toSorted((a, b) => (a.place < b.place ? -1 : 1))[n];
  const names = (should) => tableIs(`rows ${should}`, ["Name"], should);

  // A filter, which the view keeps.
  await press("Filter");
  await press("Add condition", "[role=dialog] button");
  await choose("Property", "Size");
  await choose("Condition", ">");
  await fill("Value", "2");
  await names(["Dig", "Water", "Paint"]);
  // An "or" beside it.
  await press("Add condition", "[role=dialog] button");
  await click("the second property", `document.querySelector('[aria-label="Condition 2"] [aria-label="Property"]')`);
  await press("State", "[role=option]");
  await click("its choices", `document.querySelector('[aria-label="Condition 2"] [aria-label="Value"]')`);
  await press("Open", "[role=option], [role=menuitemcheckbox], [role=checkbox]");
  await names(["Dig"]);
  await key("Escape");
  await until("the list closing", `document.querySelectorAll("[role=dialog]").length === 1 && !document.querySelector("[role=listbox]")`);
  await choose("How many have to be true", "Any of these");
  await names(["Dig", "Plant", "Water", "Paint"]);
  await key("Escape");
  await noDialog();
  await untilSame("the view keeps it", async () => Object.keys((await saved()).filter ?? {}), ["Any"]);
  await run("location.reload()");
  await names(["Dig", "Plant", "Water", "Paint"]);
  // Search is on top of it, and is not kept.
  await press("Search in this database");
  await write("pa");
  await names(["Paint"]);
  await press("End the search");
  await names(["Dig", "Plant", "Water", "Paint"]);
  await press("Filter: 2");
  await press("Remove condition 2");
  await press("Remove condition 1");
  await key("Escape");
  await names(["Dig", "Buy", "Plant", "Water", "Paint"]);

  // Order, by the menu of a column and with a second one.
  await columnMenu("State", "Sort up");
  await names(["Dig", "Plant", "Buy", "Paint", "Water"]);
  await press("Sort: 1");
  await press("Add property", "[role=dialog] button");
  await untilSame("two", async () => (await saved()).sort.length, 2);
  await press("Do not sort by State");
  await press("Do not sort by Name");
  await key("Escape");
  // Its own order, with the mouse and with keys.
  await names(["Dig", "Buy", "Plant", "Water", "Paint"]);
  const grip = async (n) => box(`(${line(n)}).querySelector("[data-grip]")`);
  const [from, to] = [await grip("Paint"), await grip("Dig")];
  await dragTo({ x: from.left + 4, y: from.y }, { x: to.left + 4, y: to.top + 3 });
  await names(["Paint", "Dig", "Buy", "Plant", "Water"]);
  await click("a cell", cell("Water", "Name"));
  await key("ArrowUp", CTRL | SHIFT);
  await names(["Paint", "Dig", "Buy", "Water", "Plant"]);
  await untilSame("and saved", async () => (await rows(d.id, {})).map((r) => r.cells[d.ids.Name].Text), ["Paint", "Dig", "Buy", "Water", "Plant"]);

  // Groups with totals, which fold.
  await press("Total of Size", "[data-slot=data-grid] button");
  await press("Sum", "[role=menuitemradio]");
  await until("the sum", `document.querySelector('[aria-label="Totals"]').innerText.includes("Sum 19 h")`);
  await columnMenu("State", "Group by it");
  await tableIs("groups", ["Name"], ["= Open, 2", "Dig", "Plant", "= Done, 2", "Paint", "Buy", "= Later, 0", "= No State, 1", "Water"]);
  await click("a group", `document.querySelector('[data-slot=data-grid] button[aria-label="Open, 2"]')`);
  await tableIs("folded", ["Name"], ["= Open, 2", "= Done, 2", "Paint", "Buy", "= Later, 0", "= No State, 1", "Water"]);
  // A new row in a group gets its value.
  await click("a new row in Later", `(() => { const all = [...document.querySelectorAll("[data-slot=data-grid] [data-line]")].sort((a, b) => a.offsetTop - b.offsetTop); const i = all.findIndex((l) => l.querySelector('[aria-label^="Later"]')); return all[i + 1].querySelector("button"); })()`);
  await write("Rest");
  await key("Enter");
  await untilSame("it has the choice", async () => (await rows(d.id)).find((r) => r.cells[d.ids.Name]?.Text === "Rest")?.cells[d.ids.State], { Text: d.pick.Later });
  await tableIs("and its group", ["Name"], ["= Open, 2", "= Done, 2", "Paint", "Buy", "= Later, 1", "Rest", "= No State, 1", "Water"]);

  // A board. Cards go to another column with the mouse and with the menu.
  await press("New view");
  await press("Board", "[role=menuitem]");
  await until("the board", `!!document.querySelector("[data-column]") && /view=/.test(location.search)`);
  const board = async () => Object.fromEntries(await Promise.all((await run(`[...document.querySelectorAll("section[data-column]")].map((c) => c.getAttribute("aria-label"))`)).map(async (n) => [n, await t.cards(n)])));
  const cardOf = (n) => `[...document.querySelectorAll("[data-card]")].find((c) => c.querySelector("[data-slot=board-card] > button").getAttribute("aria-label").includes(${js(n)}))`;
  await untilSame("cards", board, { Open: ["Dig", "Plant"], Done: ["Paint", "Buy"], Later: ["Rest"], "No State": ["Water"] });
  const { drop } = await t.drag(cardOf("Water"), t.column("Open"), 0.9);
  await drop();
  await untilSame("Water is open", async () => (await rows(d.id)).find((r) => r.cells[d.ids.Name]?.Text === "Water").cells[d.ids.State], { Text: d.pick.Open });
  await untilSame("on the board", async () => (await board())["No State"], []);
  await click("the menu of Dig", `${cardOf("Dig")}.querySelector('[aria-label="Options of Dig"]')`);
  await press("Move to", "[role=menuitem]");
  await press("Done", "[role=menuitem]");
  await untilSame("Dig is done", async () => (await board()).Done.includes("Dig"), true);
  await untilSame("saved", async () => (await rows(d.id)).find((r) => r.cells[d.ids.Name]?.Text === "Dig").cells[d.ids.State], { Text: d.pick.Done });
  await noDialog();
  await press("New row in Later");
  await fill("Name", "Sleep");
  await press("Add", "[role=dialog] button");
  await untilSame("a new card", async () => (await board()).Later.toSorted(), ["Rest", "Sleep"]);

  // A calendar.
  await press("New view");
  await press("Calendar", "[role=menuitem]");
  const events = () => run(`Object.fromEntries([...document.querySelectorAll("[data-day]")].map((e) => [e.dataset.day, [...e.querySelectorAll("[data-event]")].map((x) => x.innerText.trim())]).filter(([, x]) => x.length))`);
  await untilSame("on their days", events, { [day(10)]: ["Dig"], [day(12)]: ["Paint", "Buy"], [day(15)]: ["Plant"] });
  const [a, z] = [await box(`[...document.querySelectorAll("[data-event]")].find((e) => e.innerText.includes("Dig"))`), await box(`document.querySelector('[data-day="${day(20)}"]')`)];
  await dragTo(a, z);
  await untilSame("dragged", async () => (await events())[day(20)], ["Dig"]);
  await untilSame("saved", async () => (await rows(d.id)).find((r) => r.cells[d.ids.Name]?.Text === "Dig").cells[d.ids.When], { Text: day(20) });
  // From the list of those without a day, and the same by the menu.
  await press("Without a day 3");
  const [e, f] = [await box(`[...document.querySelectorAll('aside [data-event]')].find((x) => x.innerText.includes("Water"))`), await box(`document.querySelector('[data-day="${day(21)}"]')`)];
  await dragTo({ x: e.left + 20, y: e.y }, f);
  await untilSame("from beside it", async () => (await events())[day(21)], ["Water"]);
  await press("Options of Rest");
  await press("Move to another day", "[role=menuitem]");
  await fill("Day", day(22));
  await press("Move", "[role=dialog] button");
  await untilSame("by the menu", async () => (await events())[day(22)], ["Rest"]);
  await press("Later month");
  await untilSame("another month", async () => Object.keys(await events()).filter((k) => k.startsWith(month) && Number(k.slice(8)) < 20), []);
  await press("Today");
  await until("back", `!/day=/.test(location.search)`);

  // A list and a gallery.
  await press("New view");
  await press("List", "[role=menuitem]");
  const lines = () => run(`[...document.querySelectorAll("[data-slot=list-line] > button")].map((x) => x.getAttribute("aria-label"))`);
  await untilSame("a list", async () => (await lines()).toSorted(), ["Buy", "Dig", "Paint", "Plant", "Rest", "Sleep", "Water"]);
  await press("New view");
  await press("Gallery", "[role=menuitem]");
  await untilSame("a gallery", async () => (await run(`[...document.querySelectorAll("[data-slot=picture-card] > button")].map((x) => x.getAttribute("aria-label"))`)).length, 7);
  // One of its cards opens the row beside it.
  await press("Paint");
  await until("the row", `document.querySelector('[aria-label="The open row"] [aria-label=Title]')?.value === "Paint"`);
  await press("Close the row");
  await until("closed", `!document.querySelector('[aria-label="The open row"]')`);

  // Views: another name, a copy, another place, deleting. Each has its address.
  await press("Options of the view Gallery");
  await press("Rename", "[role=menuitem]");
  await fill("Name", "Cards");
  await press("Rename", "[role=dialog] button");
  await noDialog();
  const tabs = () => run(`[...document.querySelectorAll("[data-slot=view-tabs] nav li button")].map((x) => x.innerText.trim())`);
  await untilSame("tabs", tabs, ["Table", "Board", "Calendar", "List", "Cards"]);
  await press("Options of the view Cards");
  await press("Move left", "[role=menuitem]");
  await untilSame("another place", tabs, ["Table", "Board", "Calendar", "Cards", "List"]);
  await untilSame("saved", async () => (await info(d.id)).views.toSorted((a, b) => (a.place < b.place ? -1 : 1)).map((v) => v.name), ["Table", "Board", "Calendar", "Cards", "List"]);
  const address = await run("location.search");
  await press("Board", "[data-slot=view-tabs] button");
  await until("the board", `!!document.querySelector("section[data-column]")`);
  await t.openDb(d.id, address);
  await until("the view of the address", `!!document.querySelector("[data-slot=card-grid]")`);
  await press("Options of the view Cards");
  await press("Delete", "[role=menuitem]");
  await press("Delete", "[role=dialog] button");
  await untilSame("one less", tabs, ["Table", "Board", "Calendar", "List"]);
  console.error("AXE reached the end of views");
}, { width: 1700, ...MOUSE });
