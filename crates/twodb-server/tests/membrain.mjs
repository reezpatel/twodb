// Nora, a Niri, and surfaces with the real plugin and a model that follows a script. Started by membrain.rs.
import { browser } from "./browser.mjs";
import { tools } from "./tacktick_tools.mjs";

const { CONTROL } = process.env;
/** At this sentence, the model does one line in each round. */
const script = async (sentence, ...lines) => {
  const r = await fetch(CONTROL + "script", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify([sentence, lines.join("\n")]) });
  if (!r.ok) throw new Error(await r.text());
};
/** Tacktick wants its lists also if they are empty, as it tells the model. */
const VALUES = { add_labels: [], remove_labels: [], fields: [], clear: [] };
const FILTER = { status: [], kinds: [], assignee: [], priority: [], sizes: [], types: [], labels: [], archived: false };
const does = (tool, input) => `call ${tool} ${JSON.stringify(input)}`;

await browser(async (b) => {
  const t = tools(b, "membrain-workspace");
  const { cdp, run, until, see, gone, at, js, wait, same, untilSame, press, choose, keys, fill, value, has, hasNot, signUp, call, look, click } = t;
  const bubbles = `[...document.querySelectorAll("[data-slot=message-bubble]")]`;
  const bubble = (text, who = "") => `${bubbles}.findLast((e) => e.getAttribute("aria-label").startsWith(${js(who)}) && e.querySelector("[data-slot=bubble]")?.innerText.includes(${js(text)}))`;
  const says = (text) => until(`Nora saying "${text}"`, bubble(text, "Nora"));
  const write = async (text) => {
    await until("the field", `byName("textarea", "Message to Nora")`);
    await run(`byName("textarea", "Message to Nora").focus()`);
    await cdp("Input.insertText", { text });
  };
  const say = async (text) => {
    await write(text);
    await keys("Enter");
    await until(`"${text}" in the chat`, bubble(text, "You"));
  };
  const goTo = (name) => click(name, `[...document.querySelectorAll('nav[aria-label="Main places"] button, aside button')].find((e) => e.checkVisibility() && nameOf(e).split(",")[0] === ${js(name)})`);
  /** One of the buttons in the bubble with this text. */
  const choice = (text, name) => click(name, `[...${bubble(text)}.querySelectorAll("[data-slot=bubble-buttons] button")].find((b) => b.textContent.trim() === ${js(name)})`);
  const tool = async (text, name) => {
    // The list may still move because of a new message.
    const place = () => run(`(() => { const e = ${bubble(text)}.querySelector("[data-slot=bubble]"); e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.left + 20, y: r.top + 12 }; })()`);
    let r = await place();
    for (let last; js(last) !== js(r); r = await place()) (last = r), await wait(120);
    await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...r });
    await click(name, `${bubble(text)}.querySelector('[data-slot=message-tools] [aria-label="${name}"]')`);
    if (name === "More") await until(`the menu of "${text}"`, `${bubble(text)}.querySelector('[data-slot=message-tools] [aria-label=More]')?.getAttribute("aria-expanded") === "true"`);
  };
  await signUp();

  // From the hub. Without a model, she says what is missing.
  await press("Membrain", '[aria-label="Apps"] a');
  await at("/membrain");
  await see("Write to Nora");
  await see("Nora has no model yet");
  await look("membrain-empty");
  await call("tworouter.connections.create", { name: "fake", provider: "fake", base_url: null, fields: { api_key: "k" }, default_model: "big" });
  await b.open("/membrain");
  await see("Write to Nora");
  await gone("Nora has no model yet");

  // A first talk.
  await script("Good morning", "say Good morning, **Asha**! Nothing is due today.\\n- Mail is read\\n- *One* ticket is open");
  await say("Good morning");
  await says("Nothing is due today");
  await until("bold text", `${bubble("Nothing is due")}.querySelector("strong")?.textContent === "Asha"`);
  await until("the ticks", `document.querySelector("[data-slot=sent-ticks][data-state=read]")`);

  // Work is behind "typing…" while it lasts, and behind the message later.
  await script("What is open?", "wait 2500", "think One ticket is open, so I say that.");
  await say("What is open?");
  await see("Nora is typing");
  await click("typing", `[...document.querySelectorAll("[data-slot=typing-line] button")][0]`);
  await see("What Nora does now");
  await look("membrain-working");
  await until("the end of the work", `!document.querySelector("[data-slot=typing-line]")?.innerText.trim()`);
  await press("Close");
  await says("Thought.");
  await tool("Thought.", "Show thinking");
  await see("Behind this message");
  await see("Rounds");
  await until("the call", `document.querySelector('[role=log][aria-label="Steps of Nora"]')?.innerText.toLowerCase().includes("search")`);
  await look("membrain-thinking");
  await press("Close");

  // While she works: the next message waits, can be changed and taken back; and she can be stopped.
  await script("Take your time", "wait 60000", "say Never said");
  await script("And then the changed one", "say The changed one came");
  await say("Take your time");
  await see("Nora is typing");
  await say("And then this");
  await until("one that waits", `${bubble("And then this")}?.querySelector("[data-slot=sent-ticks]")?.dataset.state === "sent"`);
  await tool("And then this", "More");
  await press("Edit", "[role=menuitem]");
  await see("Change the message");
  await look("membrain-edit");
  await fill("Message to Nora", "And then the changed one", { enter: true });
  await until("the change", bubble("And then the changed one"));
  await say("One too many");
  await tool("One too many", "More");
  await press("Remove", "[role=menuitem]");
  await until("the message going away", `!${bubble("One too many")}`);
  await tool("And then the changed one", "More");
  await press("Send now", "[role=menuitem]");
  await says("The changed one came");

  // A reply, with the quote above both.
  await script("Which mail?", "say The one of Ben");
  await tool("Nothing is due today", "Reply");
  await until("the quote", `document.querySelector("[data-slot=quote-box]")?.innerText.includes("Good morning")`);
  await say("Which mail?");
  await says("The one of Ben");
  await until("the quote in the bubble", `${bubble("Which mail?")}.querySelector("[data-slot=quote-box]")`);

  // A question with buttons, and one as a form.
  await script("Book a table", "ask For tonight?");
  await say("Book a table");
  await see("For tonight?");
  await see("Waits for your answer");
  await look("membrain-question");
  await choice("For tonight?", "yes");
  await until("the answer", `${bubble("For tonight?")}?.innerText.includes("yes")`);
  await until("the end", `!document.body.innerText.includes("Waits for your answer")`);
  await script("Plan the trip", does("ask_user", { questions: [{ question: "Where to?", options: ["Goa", "Pune"] }, { question: "What do you like?", options: ["Beach", "Food"], multiple: true }] }));
  await say("Plan the trip");
  // One question after the other.
  await see("Where to?");
  await look("membrain-form");
  await press("Goa", "[role=radio]");
  await press("Next");
  await see("What do you like?");
  await press("Beach", "[role=checkbox]");
  await press("Food", "[role=checkbox]");
  await press("Answer");
  await until("the answers", `${bubble("Where to?")}?.innerText.includes("Goa") && ${bubble("Where to?")}.innerText.includes("Food")`);

  // Buttons that do something, and the state that they keep.
  await script("Make a board", does("send_message", { text: "Shall I make a board for the *launch*?", buttons: [{ text: "Make it", tool: "tacktick.board.create", input: { name: "Launch", prefix: "LA", mode: "task" } }, { text: "Not now", reply: "Not now" }, { text: "Read more", address: "https://example.com/boards" }] }), "say (done)");
  await script("Not now", "say Another time, then.");
  await say("Make a board");
  await says("Shall I make a board");
  await look("membrain-buttons");
  await choice("Shall I make a board", "Make it");
  await until("the button being done", `${bubble("Shall I make a board")}.querySelector("[data-slot=bubble-buttons] button[data-state=done]")`);
  await choice("Shall I make a board", "Not now");
  await says("Another time, then.");
  same("the board", (await call("tacktick.start")).boards.map((x) => x.board.prefix).includes("LA"), true);

  // A picture.
  await script("Look at this", "say A green picture.");
  await run(`(() => { const c = Object.assign(document.createElement("canvas"), { width: 640, height: 400 }); const x = c.getContext("2d"); x.fillStyle = "#0a7"; x.fillRect(0, 0, 640, 400); const d = new DataTransfer(); d.items.add(new File([Uint8Array.from(atob(c.toDataURL("image/png").split(",")[1]), (c) => c.charCodeAt(0))], "green.png", { type: "image/png" })); document.querySelector("textarea").dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); })()`);
  await see("green.png");
  await until("the picture arriving", `!document.querySelector("[data-slot=file-card] [role=progressbar]") && !byName("button", "Send")?.disabled`);
  await write("Look at this");
  await look("membrain-attach");
  await keys("Enter");
  await says("A green picture");
  await b.open("/membrain");
  await until("the picture", `[...document.querySelectorAll("[data-slot=message-bubble] img")].some((i) => i.naturalWidth > 0)`);
  await click("the picture", `[...document.querySelectorAll("[data-slot=message-bubble] img")].at(-1)?.closest("button")`);
  await until("the large picture", `[...document.querySelectorAll("[role=dialog] img")].some((i) => i.naturalWidth > 0)`);
  await look("membrain-picture");
  await keys("Escape");
  await until("the picture closing", `!document.querySelector("[role=dialog]")`);

  // A Niri: Nora starts it, it asks, and its result wakes her.
  await script("Which plan is best?", does("spawn_niri", { name: "Compare plans", task: "Compare plan A and plan B", reply: true }), "say <@$id> looks at it.");
  await script("Compare plan A and plan B", "wait 1000", "ask Only the cheap ones?");
  await say("Which plan is best?");
  await says("looks at it");
  await click("the Niri", `[...${bubble("looks at it")}.querySelectorAll("button")].find((b) => b.textContent.includes("Compare plans"))`);
  await see("Only the cheap ones?");
  await look("membrain-niri-beside");
  await press("Close");
  await goTo("Niris");
  await at("/membrain/niris");
  await see("Asks you");
  await press("Compare plans", "main button, button");
  await see("Only the cheap ones?");
  await look("membrain-niri");
  await press("yes", "[role=radio], button");
  await click("sending the answer", `[...document.querySelectorAll("button")].find((e) => ["Send", "Answer", "Send answers"].includes(nameOf(e)) && !e.disabled)`).catch(() => {});
  await until("the result", `document.querySelector("[role=log]")?.innerText.includes("ok:")`);
  await look("membrain-niri-done");
  await press("Details");
  await see("Compare plan A and plan B");
  await look("membrain-niri-details");
  await keys("Escape");
  await goTo("Nora");
  await until("the result with Nora", `${bubbles}.some((e) => e.innerText.includes("Result of a Niri") && e.innerText.includes("Compare plans"))`);
  await look("membrain-result");

  // A surface with the tickets of the board. Its controls work without the model.
  const [{ board }] = (await call("tacktick.start")).boards.filter((x) => x.board.prefix === "LA");
  for (const title of ["Write the text", "Draw a logo"]) await call("tacktick.ticket.create", { id: null, board: "LA", title, values: VALUES, items: [] });
  const page = await call("tacktick.ticket.list", { board: "LA", filter: FILTER, sort: "", after: null, count: 0 });
  const path = (p) => ({ "@path": p });
  const event = (name, context = {}) => ({ event: { name, context } });
  await script(
    "Show my tickets",
    does("create_surface", {
      title: "Launch",
      summary: "Tickets of the launch",
      components: [
        { id: "root", component: "Column", children: ["figures", "tabs"] },
        { id: "figures", component: "Grid", columns: 3, children: ["f1", "f2", "bar"] },
        { id: "f1", component: "Figure", label: "Open", value: path("/open"), note: "of all boards" },
        { id: "f2", component: "Figure", label: "Done", value: path("/done") },
        { id: "bar", component: "Progress", label: "Launch", value: path("/done"), max: 10 },
        { id: "tabs", component: "Tabs", tabs: [{ title: "Tickets", child: "tickets" }, { title: "More", child: "more" }] },
        { id: "tickets", component: "Card", title: "Tickets", description: "As they are now", child: "all" },
        { id: "all", component: "Column", children: ["list", "new"] },
        { id: "list", component: "List", children: { path: "/page/tickets", componentId: "one" }, empty: "No tickets" },
        { id: "one", component: "Row", children: ["title", "state", "urgent"], justify: "between" },
        { id: "title", component: "Text", text: path("ticket/title") },
        { id: "state", component: "Badge", text: path("name"), tone: "info" },
        { id: "urgent", component: "Button", text: "Urgent", variant: "outline", action: event("urgent", { ticket: path("name") }) },
        { id: "new", component: "Row", children: ["name", "add", "again"] },
        { id: "name", component: "TextField", label: "New ticket", value: path("/title") },
        { id: "add", component: "Button", text: "Add", variant: "primary", action: event("add", { title: path("/title") }) },
        { id: "again", component: "Button", text: "Load again", action: event("again") },
        { id: "more", component: "Column", children: ["chart", "table", "values", "box", "choice", "ask"] },
        { id: "chart", component: "Chart", label: "Tickets of each week", items: path("/weeks") },
        { id: "table", component: "Table", columns: [{ key: "label", label: "Week" }, { key: "value", label: "Tickets" }], rows: path("/weeks") },
        { id: "values", component: "KeyValue", items: { Owner: "Asha", Due: "31 December" } },
        { id: "box", component: "CheckBox", label: "Only mine", value: path("/mine") },
        { id: "choice", component: "Choice", label: "Sort by", value: path("/sort"), options: [{ value: "due", label: "Due" }, { value: "place", label: "Place" }] },
        { id: "ask", component: "Button", text: "Ask Nora", action: event("ask", { mine: path("/mine"), sort: path("/sort") }) },
      ],
      data: { page, open: 2, done: 4, title: "", mine: false, sort: "due", weeks: [{ label: "Week 1", value: 3 }, { label: "Week 2", value: 5 }, { label: "Week 3", value: 2 }] },
      actions: [
        { name: "add", tool: "tacktick.ticket.create", input: { id: null, board: "LA", title: { "@context": "title" }, values: VALUES, items: [] } },
        { name: "urgent", tool: "tacktick.ticket.change", input: { tickets: [{ "@context": "ticket" }], title: null, values: { ...VALUES, priority: "urgent" }, archived: null } },
        { name: "again", tool: "tacktick.ticket.list", input: { board: "LA", filter: FILTER, sort: "", after: null, count: 0 }, result: "/page" },
      ],
    }),
    "say Here they are: <@$id>",
  );
  await say("Show my tickets");
  await says("Here they are");
  await click("the surface", `[...${bubble("Here they are")}.querySelectorAll("button")].find((b) => b.textContent.includes("Launch"))`);
  await see("Write the text");
  await look("membrain-surface-beside");
  await press("Close");
  await goTo("Glance");
  await at("/membrain/glance");
  await press("Launch", "[data-slot=open-row] button");
  await see("Draw a logo");
  await look("membrain-surface");
  const messages = async () => (await call("membrain.nora.messages", { before: Number.MAX_SAFE_INTEGER, most: 200 })).messages.length;
  const before = await messages();
  await fill("New ticket", "Send the news");
  await press("Add");
  await untilSame("the new ticket", async () => (await call("tacktick.ticket.list", { board: "LA", filter: FILTER, sort: "", after: null, count: 0 })).tickets.map((x) => x.ticket.title).sort(), ["Draw a logo", "Send the news", "Write the text"]);
  await press("Load again");
  await see("Send the news");
  await click("Urgent", `byName("button", "Urgent")`);
  await untilSame("one being urgent", async () => (await call("tacktick.ticket.list", { board: "LA", filter: { ...FILTER, priority: ["urgent"] }, sort: "", after: null, count: 0 })).tickets.length, 1);
  same("messages without a model", await messages(), before);
  await press("More", "[role=tab]");
  await see("Tickets of each week");
  await press("Only mine", "[role=checkbox]");
  await choose("Sort by", "Place");
  await look("membrain-surface-more");
  await press("Ask Nora");
  await untilSame("the turn of Nora", async () => (await messages()) > before, true);
  await click("the menu", `document.querySelector('[data-pane=main] [aria-label="More about Launch"]')`);
  await press("Pin", "[role=menuitem]");
  await until("the pin", `document.querySelector('[data-slot=open-row] [aria-label="Pinned"]')`);

  // Settings: each is saved at once.
  await goTo("Settings");
  await see("About you and how they should work");
  await look("membrain-settings");
  await fill("About you and how they should work", "I work on the launch. Keep it short.");
  await press("Save");
  await untilSame("the instructions", async () => (await call("membrain.settings.get")).preference.instructions, "I work on the launch. Keep it short.");
  await press("Command machine", "[data-slot=open-row] button");
  await see("No machine yet");
  await look("membrain-machine");
  await press("Prompts", "[data-slot=open-row] button");
  await press("New prompt");
  await fill("Name", "weekly");
  await fill("Description", "The week in short");
  await fill("Text", "Write the week of $ARGUMENTS");
  await look("membrain-prompt");
  await press("Save");
  await see("/weekly");
  await press("Skills", "[data-slot=open-row] button");
  await press("New skill");
  await fill("Name", "travel-booking");
  await fill("When to use it", "For trips");
  await fill("Instructions", "Trains first.");
  await press("Save");
  await see("travel-booking");
  await press("MCP servers", "[data-slot=open-row] button");
  await see("Your MCP servers");
  await look("membrain-servers");
  await press("Niri templates", "[data-slot=open-row] button");
  await press("New template");
  await fill("Name", "Researcher");
  await fill("When Nora should use it", "For reading much");
  await fill("Instructions", "Read sources.");
  await look("membrain-template");
  await press("Save");
  await see("Researcher");
  await press("Tools", "[data-slot=open-row] button");
  await see("Tacktick");
  await look("membrain-tools");
  await press("Usage", "[data-slot=open-row] button");
  await see("tacktick.board.create");
  await look("membrain-usage");

  // The prompt with `/`, and a surface with `@`.
  await goTo("Nora");
  await script("Write the week of Asha", "say A good week.");
  await write("/week");
  await see("The week in short");
  await look("membrain-offers");
  await keys("Enter");
  await untilSame("the prompt", () => value("Message to Nora"), "/weekly ");
  await cdp("Input.insertText", { text: "Asha" });
  await keys("Enter");
  await says("A good week.");
  await write("Look at @Lau");
  await until("the surface being offered", `[...document.querySelectorAll("[role=option]")].some((o) => o.innerText.includes("Launch"))`);
  await keys("Enter");
  await untilSame("the name", () => value("Message to Nora"), "Look at @Launch ");
  await keys("Enter");
  await until("the link", `[...(${bubble("Look at @Launch")}?.querySelectorAll("button") ?? [])].some((b) => b.textContent.includes("Launch"))`);

  // When the model fails, she says so, and it can be tried again.
  await script("Break it", "fail");
  await say("Break it");
  await until("the error", `${bubbles}.at(-1).innerText.includes("Try again")`);
  await look("membrain-failed");

  // Without a network nothing is lost.
  await script("Are you there?", "say Always.");
  await cdp("Network.enable");
  const network = (offline) => cdp("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await network(true);
  await say("Are you there?");
  await until("one that waits", `${bubble("Are you there?")}?.querySelector("[data-slot=sent-ticks]")?.dataset.state === "waiting"`);
  await network(false);
  await says("Always.");
  same("sent once", await run(`${bubbles}.filter((e) => e.innerText.includes("Are you there?")).length`), 1);

  // In the dark, and on a phone.
  await b.dark(true);
  await look("membrain-dark");
  await b.size(390, 844);
  await b.open("/membrain");
  await says("Always.");
  await look("membrain-phone");
  await tool("Always.", "Show thinking").catch(async () => {
    await run(`${bubble("Always.")}.querySelector("[data-slot=bubble]").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }))`);
    await press("Show thinking", "[role=menuitem]");
  });
  await see("Behind this message");
  await look("membrain-thinking-phone");
  await press("Back");
  await goTo("Niris");
  await look("membrain-niris-phone");
  await press("Compare plans", "[data-slot=open-row] button");
  await until("its log", `document.querySelector("[role=log]")?.innerText.includes("ok:")`);
  await look("membrain-niri-phone");
  await press("Back");
  await goTo("Glance");
  await press("Launch", "[data-slot=open-row] button");
  await see("Send the news");
  await look("membrain-surface-phone");
  await press("More", "[role=tab]");
  await look("membrain-surface-more-phone");
  await press("Back");
  await goTo("Settings");
  await look("membrain-settings-phone");
  await press("Tools", "[data-slot=open-row] button");
  await see("Tacktick");
  await look("membrain-tools-phone");
  void [has, hasNot, wait, board];
}, { width: 1440, strict: true });
