// Every screen of Tacktick, wide and on a phone, light and dark: nothing cut off, covered or without a name, and the rules of
// axe. Also what is different on a phone. Started by tacktick.rs.
import { browser } from "./browser.mjs";
import { day, tools } from "./tacktick_tools.mjs";

await browser(async (b) => {
  const t = tools(b);
  const { cdp, run, until, see, open, at, wait, same, press, keys, fill, is, has, look, signUp, call, size, dark, untilSame, cards, card, column } = t;
  await signUp();
  await open("/tacktick/today");
  await see("No board yet");
  await look("empty");

  // Something of everything, with long and strange names.
  const none = { add_labels: [], remove_labels: [], fields: [], clear: [] };
  const long = "A very long title that certainly does not fit into one line of any phone, and Donaudampfschifffahrtsgesellschaftskapitän too";
  const g = await call("tacktick.board.create", { name: "Garden plan for the whole year and the next one", mode: "task", prefix: "GAR" });
  await call("tacktick.board.create", { name: "Home", mode: "todo", prefix: "HOME" });
  await call("tacktick.board.save", { board: { ...g.board, points: true, times: true, sizes: true } });
  const id = (n) => "01MAJTACKTACKTACKTACK0000" + n;
  const part = (kind, row) => call("tacktick.board.save_part", { part: { [kind]: { row: { board_id: g.board.id, ...row } } } });
  await part("Label", { id: id(1), name: "wet", color: "#2f8f9d" });
  await part("Label", { id: id(2), name: "a label with a long name", color: "#c8323f" });
  await part("Field", { id: id(3), kind: "choice", name: "Soil", place: "" });
  await part("Option", { id: id(4), field_id: id(3), name: "Clay", color: "#b4791f", place: "" });
  await part("Field", { id: id(5), kind: "link", name: "Where to buy it, if anywhere", place: "" });
  const status = (n) => g.statuses[n].id;
  const make = (title, values = {}, items = [], board = "GAR") => call("tacktick.ticket.create", { board, title, items, values: { ...none, ...values } });
  const me = (await call("kernel.me")).user;
  await make(long, { status: status(1), priority: "urgent", points: 3.5, minutes: 150, size: "xl", due_on: day(-2), due_time: "09:15", starts_on: day(-5), assignee: me, add_labels: [id(1), id(2)], ticket_type: g.types[1].id, description: "## Why\n\nBecause of **the rain**, `code`, and [a link](https://example.org).\n\n1. one\n2. two\n\n```\nlong code that goes on and on and on and on and on and on and on and on and on and on\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n> quote" }, ["Rake", "Water the beds that are far away from the house and need a long hose", "Sow"]);
  await make("Dig a pond", { status: status(2), priority: "high", due_on: day(), points: 1, repeats: "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE" });
  await make("Sow peas", { status: status(1), priority: "low", due_on: day(1), assignee: me });
  await make("Buy poles", { status: status(3), minutes: 30 });
  await make("Someday", { status: status(0), starts_on: day(3), due_on: day(12) });
  await make("Sub", { parent: "GAR-1" });
  await make("Call Bruno", { due_on: day(), due_time: "17:00" }, [], "HOME");
  await call("tacktick.ticket.link", { ticket: "GAR-2", other: "GAR-1", kind: "blocks", remove: false });
  await call("tacktick.ticket.save_url", { url: { id: id(6), ticket_id: (await t.ticket("GAR-1")).info.ticket.id, title: "", url: "https://example.org/a/very/long/address/that/goes/on/and/on/and/on/and/on.html?with=more&and=more" }, remove: false });
  await call("tacktick.ticket.comment", { ticket: "GAR-1", text: `Looks good, @${me}. ${"averylongwordwithoutanyspaces".repeat(5)}` });
  await call("tacktick.habit.save", { habit: { id: id(7), owner_id: me, name: "Drink water, eight glasses if it is hot", color: "#2f8f9d", schedule: "Daily", target: 8, goal_streak: 30, starts_on: day(-300), archived: false, place: "" } });
  await call("tacktick.habit.save", { habit: { id: id(8), owner_id: me, name: "Run", color: "#c4603a", schedule: { TimesAWeek: { times: 3 } }, target: 1, starts_on: day(-300), archived: false, place: "" } });
  for (const [h, n, k] of [[7, 0, 3], [7, 1, 8], [8, 0, 1], [8, 2, 1], [8, 5, 1], [8, 60, 1]]) for (let i = 0; i < k; i++) await call("tacktick.habit.check", { id: id(h), day: day(-n), undo: false });
  // A notice needs somebody else.
  const ben = await t.second();
  await ben("tacktick.ticket.comment", { ticket: "GAR-1", text: `@${me} how deep should it be? ${"Deep. ".repeat(40)}` });

  const rows = (n) => () => until("the rows", `document.querySelectorAll("main [data-slot=task-row]").length >= ${n}`);
  const title = () => until("the title", `!!document.querySelector("[aria-label=Title]")?.value && !!document.querySelector("[data-slot=feed-item]")`);
  const text = (words) => () => see(words);
  const pages = [
    ["today", "/today", rows(3)], ["week", "/week", rows(3)], ["open", "/open", rows(5)], ["closed", "/closed", rows(1)],
    ["list", "/board/GAR/list", rows(5)], ["filtered", "/board/GAR/list?priority=urgent&group=priority", rows(1)], ["nothing-fits", "/board/GAR/list?text=nothing", text("Nothing fits these filters")],
    ["columns", "/board/GAR/columns", () => until("the cards", `document.querySelectorAll("[data-card]").length === 6`)],
    ["board-calendar", "/board/GAR/calendar", () => until("the days", `document.querySelectorAll("main [role=group]").length > 27`)],
    ["timeline", "/board/GAR/timeline", () => until("the bars", `document.querySelectorAll("[data-slot=timeline-bar]").length === 4`)],
    ["timeline-year", "/board/GAR/timeline?range=year", () => until("the bars", `document.querySelectorAll("[data-slot=timeline-bar]").length === 4`)],
    ["todo", "/board/HOME/list", rows(1)], ["ticket", "/GAR-1", title], ["beside", "/board/GAR/list?ticket=GAR-1", title], ["columns-beside", "/board/GAR/columns?ticket=GAR-1", title],
    ["no-ticket", "/GAR-99", text("There is no ticket GAR-99")], ["no-board", "/board/NOPE/list", text("There is no board NOPE")],
    ["calendar", "/calendar", () => until("the days", `document.querySelectorAll("main [role=group]").length > 27`)],
    ["habits", "/habits", text("eight glasses")], ["habit", `/habits/${id(7)}`, text("In a row now")], ["notices", "/notices", text("how deep")],
    ["search", "/search?text=pond", rows(1)], ["search-empty", "/search", text("Search all boards")], ["settings", "/settings", text("The week starts on")],
    ["board-general", "/board/GAR/settings/general", text("Estimates")], ["board-statuses", "/board/GAR/settings/statuses", text("Being done")], ["board-labels", "/board/GAR/settings/labels", text("a label with a long name")],
    ["board-types", "/board/GAR/settings/types", text("Bug")], ["board-fields", "/board/GAR/settings/fields", text("Where to buy it")], ["boards", "/boards", text("Home")],
  ];
  const all = async (how) => {
    for (const [name, path, ready] of pages) {
      await open("/tacktick" + path);
      await ready();
      await look(`${how}-${name}`);
    }
  };
  /** Dialogs and menus, opened as people do. */
  const opened = async (how) => {
    const shut = async () => {
      for (let i = 0; i < 4 && (await run(`!!document.querySelector("[role=dialog], [role=menu]")`)); i++) await keys("Escape"), await wait(200);
      await until("it closing", `!document.querySelector("[role=dialog], [role=menu]")`);
    };
    const show = async (name, path, ready, steps) => {
      await open("/tacktick" + path);
      await ready();
      for (const s of steps) await press(...[s].flat());
      await wait(250);
      await look(`${how}-${name}`);
      await shut();
    };
    await show("filter", "/board/GAR/list", rows(5), ["Filter"]);
    await show("menu", "/board/GAR/list", rows(5), ["Options for GAR-2"]);
    await show("delete", "/board/GAR/list", rows(5), ["Options for GAR-2", "Delete"]);
    await show("to-board", "/board/GAR/list", rows(5), ["Options for GAR-2", "To another board"]);
    await show("selected", "/board/GAR/list", rows(5), ["Select", "All"]);
    await show("repeat", "/GAR-2", title2, ["Repeats: Every 2 weeks on Mon, Wed"]);
    await show("relation", "/GAR-2", title2, ["Relation", "Relates to"]);
    await show("link", "/GAR-2", title2, [["Link", "main button"]]);
    await show("write", "/GAR-1", title, [["Edit", "main button"]]);
    await show("happened", "/GAR-1", title, ["What happened"]);
    await show("new-habit", "/habits", text("eight glasses"), [["New habit", "main button"]]);
    await show("new-status", "/board/GAR/settings/statuses", text("Being done"), ["New status"]);
    await show("delete-status", "/board/GAR/settings/statuses", text("Being done"), ["Delete Todo"]);
    await show("choices", "/board/GAR/settings/fields", text("Soil"), ["Choices of Soil"]);
    await show("delete-board", "/board/GAR/settings/general", text("Estimates"), ["Delete this board"]);
    // Chips of quick-add, on the page and in the dialog.
    await open("/tacktick/today");
    await rows(3)();
    await fill("New ticket", "Pay rent tomorrow 5pm !high #home every month");
    await has("Repeats: Every month. Make it text");
    await look(`${how}-quick-add`);
    await fill("New ticket", "");
    await keys("Escape");
  };
  const title2 = () => until("the title", `document.querySelector("[aria-label=Title]")?.value === "Dig a pond"`);

  await all("wide");
  await opened("wide");
  await open("/tacktick/today");
  await rows(3)();
  await run("document.activeElement.blur()");
  await keys("?");
  await see("They work while you are not typing.");
  await look("wide-keys");
  await keys("Escape");
  await keys("c");
  await see("Such as: pay rent");
  await look("wide-new-ticket");
  await dark(true);
  await all("dark");
  await opened("dark");
  await size(390, 800);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await all("phone-dark");
  await dark(false);
  await all("phone");
  await opened("phone");

  // A phone: the bar at the bottom, the menu, one thing after the other, and columns one at a time.
  await open("/tacktick/today");
  await rows(3)();
  await press("Boards", "nav button");
  await at("/tacktick/boards");
  await press("Garden plan for the whole year and the next one", "main button");
  await at("/tacktick/board/GAR/columns");
  await until("the cards", `document.querySelectorAll("[data-card]").length === 6`);
  same("one column fills the phone", await run(`(() => { const r = document.querySelector("[data-column]").getBoundingClientRect(); return r.width > 300 && r.width < 390; })()`), true);
  await press("Options for GAR-5");
  await press("Move to", "[role=menuitem]");
  await wait(200);
  await look("phone-move");
  await press("Todo", "[role=menuitemradio]");
  await untilSame("moved without dragging", async () => (await cards("Todo")).includes("Someday"), true);
  await t.click("a card", `(${card("Someday")})?.querySelector("button")`);
  await until("the ticket instead of the board", `document.querySelector("[aria-label=Title]")?.value === "Someday" && !(${column("Todo")})?.checkVisibility()`);
  await press("Close the ticket");
  await is("the board again", `(${column("Todo")})?.checkVisibility()`);
  await press("Menu", "header button");
  await wait(300);
  await look("phone-menu");
  await press("Habits", "aside button");
  await see("eight glasses");
  await until("the menu closing", `document.querySelector("aside").inert`);
}, { width: 1440, strict: true });
