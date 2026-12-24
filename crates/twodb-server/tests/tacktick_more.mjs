// Habits, notices with a second user, settings of boards and of the user, spaces. Started by tacktick.rs.
import { browser } from "./browser.mjs";
import { day, tools } from "./tacktick_tools.mjs";

await browser(async (b) => {
  const t = tools(b);
  const { run, until, see, gone, open, at, js, wait, same, untilSame, press, choose, keys, fill, value, is, has, hasNot, never, signUp, call, ticket, column, rows, second } = t;
  await signUp();
  await open("/tacktick/habits");
  await see("No habits yet");

  // A habit several times a day, and one on some weekdays that is not due.
  await press("New habit", "main button");
  await fill("Name", "Drink water");
  await fill("Times a day", "0");
  await is("no creating without a number", `!byName("button", "Create")`);
  await fill("Times a day", "3");
  await fill("Goal: so many in a row", "5");
  await press("Create");
  await has("Drink water today: 0 of 3");
  await press("New habit", "main button");
  await fill("Name", "Run");
  await choose("How often", "On some weekdays");
  // Only on the day after tomorrow.
  const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const other = new Date(Date.now() + 2 * 86400_000).getDay();
  for (const n of [1, 2, 3, 4, 5]) if (n !== other) await press(names[n]);
  if (other === 0 || other === 6) await press(names[other]);
  await fill("Begins on", day(-20));
  await press("Create");
  await see("Not today");
  for (const n of [1, 2, 3]) {
    await press(`Drink water today: ${n - 1} of 3`);
    await has(`Drink water today: ${n} of 3`);
  }
  // Both at once count twice.
  await run(`(() => { const b = byName("button", "Drink water today: 3 of 3"); b.click(); b.click(); })()`);
  await has("Drink water today: 5 of 3");
  await untilSame("on the server", async () => (await call("tacktick.habit.list", { today: day(), days: 7 })).find((h) => h.habit.name === "Drink water").total, 5);
  await see("1 day in a row");
  await press("Drink water", "button");
  await see("4 to go to 5");
  await press("One less today");
  await untilSame("one less", async () => (await call("tacktick.habit.list", { today: day(), days: 7 })).find((h) => h.habit.name === "Drink water").total, 4);
  same("the map", await run(`[...document.querySelectorAll("[data-slot=year-map] [data-part]")].filter((d) => Number(d.dataset.part) >= 1).length`), 1);
  // Pausing and going on.
  await press("Options for Drink water");
  await press("Pause", "[role=menuitem]");
  await see("Paused");
  await press("Options for Drink water");
  await press("Go on", "[role=menuitem]");
  await has("One less today");
  await press("Close the habit");
  await at("/tacktick/habits");
  // An earlier day of the other one, once a day: on and off.
  await press("Run", "button");
  const before = `[...document.querySelectorAll('[aria-label="Last 7 days"] button')].at(-2)`;
  await until("the days", `!!${before}`);
  await t.click("yesterday", before);
  await until("it being counted", `${before}.getAttribute("aria-label").endsWith("1 of 1")`);
  await t.click("yesterday", before);
  await until("it being taken back", `${before}.getAttribute("aria-label").endsWith("0 of 1")`);
  await press("Options for Run");
  await press("Edit", "[role=menuitem]");
  same("what was chosen", await run(`[...document.querySelectorAll("[role=dialog] [aria-pressed=true]")].map((b) => b.getAttribute("aria-label"))`), [names[other]]);
  await fill("Name", "Run far");
  await press("Save", "[role=dialog] button");
  await has("Run far", "button");
  await press("Options for Run far");
  await press("Delete", "[role=menuitem]");
  await press("Delete", "[role=dialog] button");
  await at("/tacktick/habits");
  await gone("Run far");

  // Somebody else: assigning, mentioning, commenting and closing.
  await call("tacktick.board.create", { name: "Garden", mode: "task", prefix: "GAR" });
  const ben = await second();
  const me = (await call("kernel.me")).user;
  const values = { add_labels: [], remove_labels: [], fields: [], clear: [] };
  await ben("tacktick.ticket.create", { board: "GAR", title: "Dig a pond", items: [], values: { ...values, assignee: me, due_on: day() } });
  await ben("tacktick.habit.save", { habit: { id: "01MAJTACKTACKTACKTACK00009", owner_id: ben.user, name: "Bens reading", color: "#4f63ad", schedule: "Daily", target: 1, starts_on: day(-3), archived: false, place: "" } });
  await open("/tacktick/notices");
  await until("a notice", `document.querySelectorAll("[data-slot=open-row][data-unread]").length === 1`);
  await ben("tacktick.ticket.comment", { ticket: "GAR-1", text: `@${me} how deep?` });
  // The page asks by itself, every 15 seconds.
  for (let i = 0; i < 90 && (await run(`document.querySelectorAll("[data-slot=open-row][data-unread]").length`)) < 2; i++) await wait(200);
  await until("the second notice", `document.querySelectorAll("[data-slot=open-row][data-unread]").length === 2`);
  await until("the number in the menu", `/Notices\\s+2\\s/.test(document.querySelector("aside").innerText)`);
  await see("@Asha Rao how deep?");
  // The numbers of the menu are those of the day where the user is.
  await until("what is due today", `/Today\\s+1\\s/.test(document.querySelector("aside").innerText)`);
  await t.click("the newest notice", `document.querySelector("[data-slot=open-row] button")`);
  await until("the ticket beside it", `document.querySelector("[aria-label=Title]")?.value === "Dig a pond"`);
  await see("@Asha Rao how deep?");
  same("no id on the screen", await run(`document.body.innerText.includes(${js(me)})`), false);
  await until("only one is new", `document.querySelectorAll("[data-slot=open-row][data-unread]").length === 1`);
  await press("All seen");
  await until("nothing new", `document.querySelectorAll("[data-slot=open-row][data-unread]").length === 0`);
  // Mentioning Ben: typed as a name, saved as an id, and Ben is told.
  await fill("Write a comment", "Two metres, @be");
  await until("the offer", `[...document.querySelectorAll("[role=option]")].some((o) => o.textContent === "Ben Okri")`);
  await keys("Enter");
  await untilSame("the name", () => value("Write a comment"), "Two metres, @Ben Okri ");
  await press("Comment", "main button");
  await see("Two metres, @Ben Okri");
  await untilSame("Ben is told", async () => (await ben("tacktick.notice.list", { count: 10, unseen_only: true })).notices.map((n) => n.kind), ["mentioned"]);
  // Not theirs: no button to change it.
  same("one comment can be changed", await run(`document.querySelectorAll('[aria-label="Edit the comment"]').length`), 1);
  await press("What happened");
  await see("Ben Okri created this ticket");

  // Two people write the description at the same time.
  await press("Write", "main button");
  await fill("Description", "Mine");
  await ben("tacktick.ticket.change", { tickets: ["GAR-1"], values: { ...values, description: "Bens text" } });
  for (let i = 0; i < 90 && !(await run(`document.body.innerText.includes("Somebody changed it meanwhile")`)); i++) await wait(200);
  await see("Somebody changed it meanwhile");
  same("what is typed stays", await value("Description"), "Mine");
  await press("Save", "main button");
  await untilSame("saved", async () => (await ticket("GAR-1")).info.ticket.description, "Mine");

  // Ben's habit can only be read.
  await open("/tacktick/habits");
  await press("Bens reading", "button");
  await see("Ben Okri. Every day");
  await never("somebody else's habit can be changed", `byName("button", "Options for Bens reading") || byName("button", "Bens reading today: 0 of 1")`);

  // Settings of the board.
  await open("/tacktick/board/GAR/columns");
  await press("Settings of the board");
  await at("/tacktick/board/GAR/settings/general");
  await fill("Name", "Big garden", { enter: true });
  await has("Big garden", "aside button");
  await press("Points", "[role=switch]");
  await untilSame("points", async () => (await call("tacktick.start")).boards[0].board.points, true);
  await press("Statuses", "[role=toolbar] button");
  await press("New status");
  await fill("Name", "Review");
  await press("Create", "[role=dialog] button");
  await has("Edit Review");
  await press("Move Review up");
  const order = async () => (await call("tacktick.start")).boards[0].statuses.map((s) => s.name);
  await untilSame("the order", order, ["Backlog", "Todo", "In progress", "Done", "Review", "Cancelled"]);
  await press("Move Review up");
  await untilSame("the order", order, ["Backlog", "Todo", "In progress", "Review", "Done", "Cancelled"]);
  await press("Edit Review");
  await fill("Name", "Checking");
  await press("Save", "[role=dialog] button");
  await has("Edit Checking");
  // The tickets of a deleted status get another one.
  await press("Delete Todo");
  await choose("Its tickets get", "Checking");
  await press("Delete", "[role=dialog] button");
  await hasNot("Edit Todo");
  same("its ticket", (await ticket("GAR-1")).info.status, "Checking");
  await press("Labels", "[role=toolbar] button");
  await see("No labels yet");
  await press("New label");
  await fill("Name", "Wet");
  await press("Red", "[role=radio]");
  await press("Create", "[role=dialog] button");
  await has("Edit Wet");
  same("its color", (await call("tacktick.start")).boards[0].labels.map((l) => [l.name, l.color]), [["Wet", "#c8323f"]]);
  await press("Types", "[role=toolbar] button");
  await press("Edit Bug");
  await choose("Icon", "Hammer");
  await press("Save", "[role=dialog] button");
  await untilSame("the icon", async () => (await call("tacktick.start")).boards[0].types.find((x) => x.name === "Bug").icon, "hammer");
  await press("Fields", "[role=toolbar] button");
  await press("New field");
  await fill("Name", "Soil");
  await choose("Kind", "Choice");
  await press("Create", "[role=dialog] button");
  await press("Choices of Soil");
  await press("New choice");
  await fill("Name", "Clay");
  await press("Create");
  await has("Edit Clay");
  await press("Close");
  await until("no dialog", `!document.querySelector("[role=dialog]")`);
  await open("/tacktick/GAR-1");
  await choose("Soil", "Clay");
  await untilSame("the choice", async () => (await ticket("GAR-1")).info.fields.length, 1);

  // To another space: then it is only there.
  const spaces = await call("kernel.spaces");
  await call("kernel.space.create", { name: "Work" });
  await open("/tacktick/board/GAR/settings/general");
  await press("To another space");
  await press("Move", "[role=dialog] button");
  await see("It is in Work.");
  await press("Spaces", "aside button");
  await press("Work", "[role=checkbox]");
  await keys("Escape");
  await until("the menu without the board", `!!document.querySelector("aside") && ![...document.querySelectorAll("aside button")].some((b) => b.textContent.includes("Big garden"))`);
  // A link to a ticket in a space that is not selected still works.
  await open("/tacktick/GAR-1");
  await until("the ticket", `document.querySelector("[aria-label=Title]")?.value === "Dig a pond"`);
  await press("Spaces", "aside button");
  await press("Work", "[role=checkbox]");
  await keys("Escape");
  await has("Big garden", "aside button");
  same("two spaces", spaces.length, 1);

  // Settings of the user.
  await open("/tacktick/settings");
  await choose("The week starts on", "Sunday");
  await press("Comments on tickets I watch", "[role=switch]");
  await fill("What is due, every morning at", "08:15", { leave: true });
  await untilSame("the settings", async () => ((p) => [p?.week_starts, p?.notify_comments, p?.notify_assigned, p?.morning])((await call("tacktick.start")).preference), ["sunday", false, true, "08:15"]);
  await open("/tacktick/calendar");
  await until("weeks from Sunday", `(() => { const t = document.querySelector("main").innerText; return t.indexOf("Sun") >= 0 && t.indexOf("Sun") < t.indexOf("Mon"); })()`);
  // Another time zone has another day: one of these two is not on the day of this computer.
  const zone = async (z) => (await call("tacktick.preference.save", { preference: { ...(await call("tacktick.start")).preference, time_zone: z } }), await open("/tacktick/calendar"));
  const days = [];
  for (const z of ["Pacific/Kiritimati", "Pacific/Pago_Pago"]) {
    await zone(z);
    await until("the calendar", `!!document.querySelector("main [aria-current=date]")`);
    days.push(await run(`document.querySelector("main [aria-current=date]").getAttribute("aria-label")`));
  }
  same("another day there", days[0] !== days[1], true);
  await zone("UTC");

  // Archived: only to read, and back again.
  await open("/tacktick/board/GAR/settings/general");
  await press("Archive this board");
  await has("Take it out of the archive");
  await open("/tacktick/GAR-1");
  await see("The board is archived, so nothing here can be changed.");
  await never("an archived ticket can be changed", `byName("textarea", "Title") || byName("textarea", "Write a comment") || byName("button", "File")`);
  await open("/tacktick/settings");
  await press("Open Big garden");
  await at("/tacktick/board/GAR/list");
  await see("This board is archived");
  await press("Take it out of the archive");
  await see("The board is back.");
  // Deleting needs its short name.
  await open("/tacktick/board/GAR/settings/general");
  await press("Delete this board");
  await fill("Type GAR to delete it", "garden");
  await never("deleting with the wrong name", `byName("[role=dialog] button", "Delete")`, 200);
  await fill("Type GAR to delete it", "gar");
  await press("Delete", "[role=dialog] button");
  await at("/tacktick/today");
  await see("No board yet");
  await open("/tacktick/board/GAR/list");
  await see("There is no board GAR");
  void [column, rows];
}, { strict: true });
