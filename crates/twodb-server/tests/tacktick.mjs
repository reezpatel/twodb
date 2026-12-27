// Boards and tickets with the real plugin. Started by tacktick.rs.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browser } from "./browser.mjs";
import { day, tools } from "./tacktick_tools.mjs";

await browser(async (b) => {
  const t = tools(b);
  const { cdp, run, until, see, gone, open, at, js, wait, same, untilSame, press, choose, keys, fill, value, is, has, hasNot, signUp, call, ticket, drag, card, cards, column, rows, click } = t;
  /** With the menu, until the page is there. */
  const go = async (name) => {
    await press(name, "aside button");
    await until(`the page "${name}"`, `document.querySelector("h1").textContent === ${js(name)}`);
  };
  await signUp();

  // From the hub, and the first board.
  await press("Tacktick", '[aria-label="Apps"] a');
  await at("/tacktick/today");
  await see("No board yet");
  await press("New board", "main button");
  await fill("Name", "Garden Plan");
  same("a short name", await value("Short name"), "GP");
  await fill("Short name", "g");
  await is("no creating with one letter", `!byName("button", "Create")`);
  await fill("Short name", "gar");
  await press("Create");
  await at("/tacktick/board/GAR/columns");
  await until("the columns", `document.querySelectorAll("[data-column]").length === 5`);

  // The same short name again is refused, and what was typed stays.
  await press("New board", "aside button");
  await fill("Name", "Second");
  await fill("Short name", "GAR");
  await press("Create");
  await see("Another board of this workspace has it.");
  same("the name stays", await value("Name"), "Second");
  await fill("Short name", "HOME");
  await choose("Kind", "Todo list");
  await press("Create");
  await at("/tacktick/board/HOME/list");
  await see("Nothing to do here");

  // Quick-add: chips say what was understood, and one can become text again.
  await fill("New ticket", "Water 5 plants tomorrow 17:30 !high #daily");
  await has("Due: Tomorrow. Make it text");
  await has("Time: 17:30. Make it text");
  await has("Priority: High. Make it text");
  await press("Priority: High. Make it text");
  await hasNot("Priority: High. Make it text");
  await keys("Enter");
  await untilSame("the first ticket", rows, ["Water 5 plants !high"]);
  same("the line is empty", await value("New ticket"), "");
  const first = (await ticket("HOME-1")).info;
  same("what it is", [first.ticket.due_on, first.ticket.due_time, first.ticket.priority, first.labels.length], [day(1), "17:30", null, 1]);
  // Both at once: Enter twice makes one ticket.
  await run(`(() => { const send = window.fetch; window.tries = 0; window.fetch = async (u, o) => { if (o?.body?.includes("tacktick.ticket.quick")) { window.tries++; await new Promise((ok) => setTimeout(ok, 300)); } return send(u, o); }; })(); 0`);
  await fill("New ticket", "Buy seeds");
  await keys(["Enter", "Enter"]);
  await untilSame("two tickets", rows, ["Water 5 plants !high", "Buy seeds"]);
  await wait(400);
  same("asked only once", await run("window.tries"), 1);
  same("only once", (await call("tacktick.ticket.list", { board: "HOME", filter: { archived: false, assignee: [], kinds: [], labels: [], priority: [], sizes: [], status: [], types: [] }, sort: "place", count: 10 })).tickets.length, 2);
  // It was made but the answer got lost: trying again does not make it twice.
  await run(`(() => { const send = window.fetch; window.fetch = async (u, o) => { const r = await send(u, o); if (!o?.body?.includes("tacktick.ticket.quick")) return r; window.fetch = send; throw new TypeError("Failed to fetch"); }; })(); 0`);
  await fill("New ticket", "Mend the hose");
  await keys("Enter");
  await until("the first try", `!window.fetch.toString().includes("Failed to fetch")`);
  await wait(300);
  same("what was typed stays", await value("New ticket"), "Mend the hose");
  await keys("Enter");
  await untilSame("the line is empty again", () => value("New ticket"), "");
  same("only one hose", (await rows()).filter((r) => r === "Mend the hose").length, 1);
  await wait(300);
  await untilSame("only one after the answer", rows, ["Water 5 plants !high", "Buy seeds", "Mend the hose"]);
  await call("tacktick.ticket.delete", { tickets: ["HOME-3"] });
  // To another board by its short name.
  // A day that is neither today nor tomorrow, no matter when this runs.
  const later = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][(new Date().getDay() + 3) % 7];
  await fill("New ticket", `Dig a pond /GAR next ${later}`);
  await keys("Enter");
  await see("GAR-1 added: Dig a pond");
  await press("Open", "[data-slot=toaster] button");
  await untilSame("beside the list", () => run("location.search"), "?ticket=GAR-1");
  await until("the ticket", `document.querySelector("[aria-label=Title]")?.value === "Dig a pond"`);
  await press("Close the ticket");

  // Columns: new ones, dragging and the menu.
  await go("Garden Plan");
  await untilSame("on the board", () => cards("Todo"), ["Dig a pond"]);
  for (const title of ["Plant beans", "Sow peas"]) {
    await press("New ticket in Todo");
    await fill("Title", title);
    await press("Create");
    await until("the dialog closing", `!document.querySelector("[role=dialog]")`);
  }
  await untilSame("three", () => cards("Todo"), ["Dig a pond", "Plant beans", "Sow peas"]);
  let d = await drag(card("Sow peas"), card("Dig a pond"), 0.1);
  same("where it will be", await run(`!!document.querySelector("[data-slot=drop-line]")`), true);
  await d.drop();
  await untilSame("dragged to the top", () => cards("Todo"), ["Sow peas", "Dig a pond", "Plant beans"]);
  await until("nothing opened by the drag", `!location.search`);
  // Between two others, further down.
  d = await drag(card("Sow peas"), card("Dig a pond"), 0.9);
  await d.drop();
  await untilSame("dragged between", () => cards("Todo"), ["Dig a pond", "Sow peas", "Plant beans"]);
  await wait(400);
  await untilSame("also on the server", () => cards("Todo"), ["Dig a pond", "Sow peas", "Plant beans"]);
  d = await drag(card("Sow peas"), card("Dig a pond"), 0.1);
  await d.drop();
  await untilSame("back at the top", () => cards("Todo"), ["Sow peas", "Dig a pond", "Plant beans"]);
  d = await drag(card("Dig a pond"), `${column("In progress")}.querySelector("[data-cards]")`, 0.3);
  await d.drop();
  await untilSame("dragged into a column", () => cards("In progress"), ["Dig a pond"]);
  await untilSame("on the server", async () => (await ticket("GAR-1")).info.status, "In progress");
  // Escape while dragging changes nothing.
  d = await drag(card("Dig a pond"), `${column("Done")}.querySelector("[data-cards]")`, 0.3);
  await keys("Escape");
  await d.drop();
  await wait(300);
  same("not moved", await cards("In progress"), ["Dig a pond"]);
  // The keyboard: the menu, then "Down".
  await run(`byName("button", "Options for GAR-3").focus()`);
  await keys("Enter");
  await press("Down", "[role=menuitem]");
  await untilSame("one down", () => cards("Todo"), ["Plant beans", "Sow peas"]);
  await press("Options for GAR-3");
  await press("Move to", "[role=menuitem]");
  await press("Done", "[role=menuitemradio]");
  await untilSame("moved by the menu", () => cards("Done"), ["Sow peas"]);
  await press("Options for GAR-3");
  await press("Open again", "[role=menuitem]");
  await untilSame("open again", () => cards("Todo"), ["Plant beans", "Sow peas"]);
  // Loading again shows the same order.
  await open("/tacktick/board/GAR/columns");
  await until("the cards", `document.querySelectorAll("[data-card]").length === 3`);
  same("after loading again", await cards("Todo"), ["Plant beans", "Sow peas"]);

  // Everything of a ticket.
  await call("tacktick.board.save", { board: { ...(await call("tacktick.start")).boards.find((x) => x.board.prefix === "GAR").board, points: true, times: true, sizes: true } });
  const board = (await call("tacktick.start")).boards.find((x) => x.board.prefix === "GAR").board.id;
  const id = (n) => "01MAJTACKTACKTACKTACK0000" + n;
  for (const [n, name, kind] of [[1, "Place", "text"], [2, "Cost", "number"], [3, "Delivery", "day"], [4, "Soil", "choice"], [5, "Paid", "checkbox"], [6, "Shop", "link"]]) await call("tacktick.board.save_part", { part: { Field: { row: { board_id: board, id: id(n), kind, name, place: "" } } } });
  await call("tacktick.board.save_part", { part: { Option: { row: { board_id: board, field_id: id(4), id: id(7), name: "Clay", color: "#4f63ad", place: "" } } } });
  await open("/tacktick/GAR-2");
  await until("the title", `document.querySelector("[aria-label=Title]")?.value === "Plant beans"`);
  await fill("Title", "Plant runner beans", { enter: true });
  const now = async () => (await ticket("GAR-2")).info.ticket;
  await untilSame("the title", async () => (await now()).title, "Plant runner beans");
  // Escape takes it back.
  await fill("Title", "Nonsense");
  await keys("Escape");
  await run("document.activeElement.blur()");
  same("taken back", await value("Title"), "Plant runner beans");
  await choose("Assignee", "Asha Rao (me)");
  await choose("Priority", "Urgent");
  await choose("Type", "Feature");
  await choose("Size", "XL");
  await fill("Start", day(-1), { leave: true });
  await fill("Due", day(2), { leave: true });
  await has("Time", "input");
  await fill("Time", "09:15", { leave: true });
  await fill("Points", "abc", { enter: true });
  await see("A number");
  await fill("Points", "3,5", { enter: true });
  await fill("Estimate", "1.5 h", { enter: true });
  await untilSame("written in full", () => value("Estimate"), "1 h 30 min");
  await untilSame("on the server", async () => (({ priority, size, starts_on, due_on, due_time, points, minutes, assignee_id }) => [priority, size, starts_on, due_on, due_time, points, minutes, !!assignee_id])(await now()), ["urgent", "xl", day(-1), day(2), "09:15", 3.5, 90, true]);
  // A label that does not exist yet.
  await press("Labels", "button");
  await fill("Search or create", "spring", { enter: true });
  await until("it being chosen", `!!byName("[role=option][aria-selected=true]", "spring")`);
  await keys("Escape");
  await has("Labels: spring", "button");
  await fill("Place", "South bed", { enter: true });
  await fill("Cost", "12.5", { enter: true });
  await fill("Delivery", day(3), { leave: true });
  await choose("Soil", "Clay");
  await press("Paid", "[role=checkbox]");
  await fill("Shop", "javascript:alert(1)", { enter: true });
  await see("https://…");
  await fill("Shop", "https://shop.example/beans", { enter: true });
  await has("Open Shop");
  const fields = async () => Object.fromEntries((await ticket("GAR-2")).info.fields.map((f) => [f.field_id.at(-1), Object.values(Object.values(f.value)[0])[0]]));
  await untilSame("own fields", fields, { 1: "South bed", 2: 12.5, 3: day(3), 4: id(7), 5: true, 6: "https://shop.example/beans" });
  await fill("Cost", "", { enter: true });
  await choose("Soil", "None");
  await press("Delivery: none");
  await untilSame("own fields emptied", fields, { 1: "South bed", 5: true, 6: "https://shop.example/beans" });

  // Text with Markdown. HTML in it is only text.
  await press("Write", "main button");
  await fill("Description", "Along the **south** wall <img src=x onerror=window.hacked=1>\n\n- [link](javascript:alert(1))");
  await keys("Enter", 2);
  await until("the text", `[...document.querySelectorAll("[data-slot=markdown] strong")].some((s) => s.textContent === "south")`);
  same("nothing of it runs", await run(`[document.querySelectorAll("[data-slot=markdown] img, [data-slot=markdown] a").length, !!window.hacked]`), [0, false]);
  // Closed while writing: it is still there afterwards.
  await press("Edit", "main button");
  await fill("Description", "Half a thought");
  await go("Today");
  await run("history.back()");
  await untilSame("what was begun", () => value("Description"), "Half a thought");
  await press("Cancel");
  await until("the old text", `[...document.querySelectorAll("[data-slot=markdown] strong")].some((s) => s.textContent === "south")`);

  // The checklist.
  for (const text of ["Rake", "Water", "Sow"]) await fill("Add to the checklist", text, { enter: true });
  await until("three points", `document.querySelectorAll("[data-slot=check-row]").length === 3`);
  await press("Rake", "[role=checkbox]");
  await see("1 of 3 done");
  await press("Options for Sow");
  await press("Up", "[role=menuitem]");
  await fill("Text of Water", "Water well", { enter: true });
  const items = async () => (await ticket("GAR-2")).items.map((i) => `${i.text}${i.done ? " x" : ""}`);
  await untilSame("the checklist", items, ["Rake x", "Sow", "Water well"]);
  await press("Options for Rake");
  await press("Remove", "[role=menuitem]");
  await untilSame("without the first", items, ["Sow", "Water well"]);

  // Sub-tickets, relations, links.
  await fill("Add a sub-ticket", "Buy poles", { enter: true });
  await has("GAR-4 Buy poles", "button");
  await press("Done: GAR-4 Buy poles", "[role=checkbox]");
  await see("1 of 1 done");
  await press("Relation");
  await press("Is blocked by", "[role=menuitem]");
  await fill("Number or words", "pond");
  await until("only the pond", `document.querySelectorAll("[role=dialog] [data-slot=open-row]").length === 1`);
  await press("Dig a pond", "[role=dialog] button");
  await see("Is blocked by · GAR-1");
  await untilSame("blocked", async () => (await ticket("GAR-2")).info.blocked, true);
  await press("Link", "main button");
  await fill("Address", "example.org/beans");
  await fill("Title", "How to");
  await press("Add", "[role=dialog] button");
  await has("How to", "button");
  same("a whole address", (await ticket("GAR-2")).urls.map((u) => u.url), ["https://example.org/beans"]);
  await press("Edit the link How to");
  await fill("Title", "How to plant");
  await press("Save", "[role=dialog] button");
  await has("How to plant", "button");

  // Files: chosen, shown, dropped by mistake, removed.
  const folder = mkdtempSync(join(tmpdir(), "tacktick-"));
  writeFileSync(join(folder, "bed.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGMw7nDBihiGlgQA5PA/wTrpPEYAAAAASUVORK5CYII=", "base64"));
  writeFileSync(join(folder, "notes.txt"), "beans and peas");
  const { root } = await cdp("DOM.getDocument");
  const { nodeId } = await cdp("DOM.querySelector", { nodeId: root.nodeId, selector: "input[type=file]" });
  await run(`(() => { const send = window.fetch; window.asked = []; window.fetch = (u, o) => { try { window.asked.push(JSON.parse(o.body).method); } catch {} return send(u, o); }; })(); 0`);
  await cdp("DOM.setFileInputFiles", { nodeId, files: [join(folder, "bed.png"), join(folder, "notes.txt")] });
  await has("Open bed.png");
  await has("Open notes.txt");
  await has("Remove notes.txt");
  // Said to be complete at once, not only when somebody opens it.
  await until("both finished", `window.asked.filter((m) => m === "kernel.file.finish").length === 2`);
  await press("Open bed.png");
  await until("the picture", `[...document.querySelectorAll("[role=dialog] img")].some((i) => i.naturalWidth === 8)`);
  await press("Close", "[role=dialog] button");
  // What is saved is what was sent.
  const f = (await ticket("GAR-2")).files.find((x) => x.name === "notes.txt");
  const link = await call("kernel.file.download_link", { table: "tacktick__ticket_file", key: [f.ticket_id, f.id], file: f.file, name: f.name });
  same("the file", await (await fetch(link)).text(), "beans and peas");
  await press("Remove notes.txt");
  await hasNot("Open notes.txt");
  // Dropped on the ticket.
  writeFileSync(join(folder, "plan.txt"), "a plan");
  const over = await run(`pointOf(document.querySelector("[aria-label='Write a comment']"))`);
  const data = { items: [], files: [join(folder, "plan.txt")], dragOperationsMask: 1 };
  for (const kind of ["dragEnter", "dragOver", "drop"]) await cdp("Input.dispatchDragEvent", { type: kind, ...over, data });
  await has("Open plan.txt");
  await has("Remove plan.txt");

  // Comments.
  await fill("Write a comment", "Looks *good*");
  await keys("Enter", 2);
  await until("the comment", `[...document.querySelectorAll("[data-slot=feed-item] em")].some((e) => e.textContent === "good")`);
  await untilSame("the field is empty", () => value("Write a comment"), "");
  await press("Edit the comment");
  await fill("Comment", "Looks *very good*");
  await press("Save", "main button");
  await until("the change", `[...document.querySelectorAll("[data-slot=feed-item] em")].some((e) => e.textContent === "very good")`);
  await see(", edited");
  await press("What happened");
  await see("Asha Rao created this ticket");
  await press("Delete the comment");
  await press("Delete", "[role=dialog] button");
  await gone("very good");
  // Watching.
  await press("Stop watching");
  await has("Watch");
  await untilSame("nobody watches", async () => (await ticket("GAR-2")).watchers.length, 0);

  // Part of another one, and back.
  await open("/tacktick/GAR-1");
  await press("No other ticket", "button");
  await press("Plant runner beans", "[role=dialog] button");
  await untilSame("a sub-ticket", async () => !!(await ticket("GAR-1")).parent, true);
  await has("GAR-2 Plant runner beans", "button");
  await press("Part of: none");
  await untilSame("alone again", async () => !!(await ticket("GAR-1")).parent, false);

  // A repeating ticket: closing it makes the next.
  await open("/tacktick/HOME-2");
  await fill("Due", day(0), { leave: true });
  await press("Repeats: never");
  await choose("Unit", "day");
  await fill("Every", "3");
  await see("Every 3 days");
  await press("Save", "[role=dialog] button");
  await has("Repeats: Every 3 days");
  await fill("Add to the checklist", "Peas", { enter: true });
  await until("the point", `!!byName("[role=checkbox]", "Peas")`);
  await wait(200);
  await press("Done: HOME-2 Buy seeds", "[role=checkbox]");
  await see("It repeats, so the next one is there now.");
  await go("Second");
  await untilSame("the next one", rows, ["Water 5 plants !high", "Buy seeds"]);
  same("when", (await ticket("HOME-4")).info.ticket.due_on, day(3));

  // Smart lists: a day for each part, and what is typed gets the day of the list.
  await go("Today");
  await fill("New ticket", "Call Bruno /HOME");
  await has("Due: Today. Make it text");
  await keys("Enter");
  await untilSame("today", rows, ["= Today", "Call Bruno"]);
  await go("Tomorrow");
  await untilSame("tomorrow", rows, ["= Tomorrow", "Water 5 plants !high"]);
  await go("Closed");
  await until("closed ones", `document.querySelectorAll("main [data-slot=task-row]").length === 2`);

  // Done, and undone with the key.
  await go("Today");
  await untilSame("today", rows, ["= Today", "Call Bruno"]);
  await keys(["j", "e"]);
  await untilSame("done", rows, []);
  await keys("z");
  await untilSame("undone", rows, ["= Today", "Call Bruno"]);

  // Filters, order and groups are in the address.
  await open("/tacktick/board/GAR/list");
  await until("the rows", `document.querySelectorAll("main [data-slot=task-row]").length === 3`);
  await press("Filter");
  await press("Priority", "button");
  await press("Urgent", "[role=option]");
  await keys(["Escape", "Escape"]);
  await untilSame("only the urgent one", rows, ["= Todo", "Plant runner beans"]);
  await until("the address", `new URLSearchParams(location.search).get("priority") === "urgent"`);
  await run("location.reload()");
  await wait(300);
  await untilSame("after loading again", rows, ["= Todo", "Plant runner beans"]);
  await press("Clear the filters");
  await until("all of them", `document.querySelectorAll("main [data-slot=task-row]").length === 3`);
  await fill("Search on this board", "pond");
  await untilSame("by a word", rows, ["= In progress", "Dig a pond"]);
  await press("Clear the filters");

  // Many at once.
  await press("Select");
  await press("All");
  await see("3 selected");
  await press("Priority", "[role=toolbar] button");
  await press("Low", "[role=menuitem]");
  await see("3 tickets changed.");
  await untilSame("all of them", async () => (await Promise.all(["GAR-1", "GAR-2", "GAR-3"].map(ticket))).map((x) => x.info.ticket.priority), ["low", "low", "low"]);
  await press("End selecting");

  // Calendar and timeline.
  await press("Calendar", "[role=toolbar] button");
  await at("/tacktick/board/GAR/calendar");
  await is("it is on its days", `[...document.querySelectorAll("main [role=grid] button, main button")].some((b) => (b.getAttribute("aria-label") ?? b.textContent).includes("Plant runner beans"))`);
  await press("Timeline", "[role=toolbar] button");
  await is("a bar", `document.querySelector("[data-slot=timeline-bar]")?.getAttribute("aria-label").includes("Plant runner beans")`);
  await click("the bar", `[...document.querySelectorAll("[data-slot=timeline-bar]")].find((b) => b.getAttribute("aria-label").includes("Plant runner beans"))`);
  await untilSame("beside it", () => value("Title"), "Plant runner beans");

  // To another board: another number, and the old address still works.
  await press("Options for GAR-2");
  await press("To another board", "[role=menuitem]");
  await press("Move", "[role=dialog] button");
  await until("the new name", `new URLSearchParams(location.search).get("ticket") === "HOME-6"`);
  await open("/tacktick/GAR-2");
  await at("/tacktick/HOME-6");
  await until("the title", `document.querySelector("[aria-label=Title]")?.value === "Plant runner beans"`);

  // The archive and deleting.
  await press("Options for HOME-6");
  await press("Archive", "[role=menuitem]");
  await see("This ticket is in the archive.");
  await press("Undo", "[data-slot=toaster] button");
  await gone("This ticket is in the archive.");
  await press("Options for HOME-6");
  await press("Delete", "[role=menuitem]");
  await see("This cannot be undone.");
  await press("Delete", "[role=dialog] button");
  await at("/tacktick/board/HOME/list");
  await open("/tacktick/HOME-6");
  await see("There is no ticket HOME-6");

  // Search over all boards.
  await press("Search", "header button");
  await fill("Search all tickets", "bruno");
  await untilSame("found", rows, ["Call Bruno"]);
  await run("location.reload()");
  await wait(300);
  await untilSame("also after loading again", rows, ["Call Bruno"]);
  await fill("Search all tickets", "nowhere at all");
  await see("Nothing found");

  // What the server refuses is taken back and said.
  await open("/tacktick/board/GAR/columns");
  await until("the cards", `document.querySelectorAll("[data-card]").length === 2`);
  await run(`(() => { const send = window.fetch; window.fetch = async (u, o) => (o?.body?.includes("tacktick.ticket.place") ? new Response(JSON.stringify({ error: { message: "The disk is full.", data: { code: "internal" } } })) : send(u, o)); })()`);
  d = await drag(card("Sow peas"), `${column("Done")}.querySelector("[data-cards]")`, 0.3);
  await d.drop();
  await see("The disk is full.");
  await untilSame("back where it was", () => cards("Todo"), ["Sow peas"]);

  // Asks for changes while it is seen.
  await call("tacktick.ticket.change", { tickets: ["GAR-3"], title: "Sow sugar peas", values: { add_labels: [], remove_labels: [], fields: [], clear: [] } });
  for (let i = 0; i < 90 && !(await cards("Todo")).includes("Sow sugar peas"); i++) await wait(200);
  same("the change of somebody else", await cards("Todo"), ["Sow sugar peas"]);

  // Only ids are kept in the browser.
  const kept = await run(`JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage), document.cookie])`);
  for (const word of ["pond", "peas", "Garden", "Asha"]) if (kept.includes(word)) throw new Error(`the browser keeps "${word}": ${kept}`);

  // The session ends: what was begun stays on the page, otherwise it goes to the sign-in and back.
  await open("/tacktick/GAR-1");
  await fill("Write a comment", "Not lost");
  await cdp("Network.clearBrowserCookies");
  await press("Comment", "main button");
  await see("You are signed out");
  await press("Continue", "[role=dialog] button");
  same("the text is still there", await value("Write a comment"), "Not lost");
  // Nothing is unsaved, so there is no question.
  await fill("Write a comment", "");
  await press("Today", "aside button");
  await at("/sign-in");
  await press("Use a passkey", "button");
  await until("back where it was", `location.pathname.startsWith("/tacktick/")`);
  await see("Garden Plan");
}, { strict: true });
