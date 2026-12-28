import assert from "node:assert/strict";
import { browser } from "../../../crates/twodb-server/tests/browser.mjs";

const width = Number(process.env.WIDTH);
const phone = width < 500;
await browser(
  async ({ size, dark, run, until, see, gone, press, type, key, choose, open, at, picture, cdp }) => {
    await size(width, phone ? 800 : 900);
    if (phone) await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    const write = async (text) => {
      await run(`document.querySelector("[data-slot=composer] textarea").focus()`);
      await cdp("Input.insertText", { text });
    };
    const asked = (method) => run(`divine.asked.filter((a) => a.method === "worker.${method}").map((a) => a.params)`);
    const p = (n) => `${phone ? "phone" : "wide"}-${n}`;
    const menu = async () => phone && press("Show menu");
    const row = (name) => `[...document.querySelectorAll("[data-slot=business-sidebar-row]")].find((r) => r.innerText.includes(${JSON.stringify(name)}))`;
    const marker = (name) => run(`${row(name)}?.querySelector("[data-slot=state-dot], [role=status], [role=img]")?.getAttribute("aria-label") ?? null`);

    /** A button that is only there under the pointer. */
    const below = (label) => run(`(() => { const b = document.querySelector(${JSON.stringify(`[aria-label="${label}"]`)}); if (b.getAttribute("aria-haspopup") === "menu") b.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, ctrlKey: false })); else b.click(); })()`);

    // The list: one group for each folder, the one used last first.
    await open("/");
    await see("Say what the agent should do, and where it works.");
    await until("the number in the title", `document.title === "(2) Decode"`);
    await menu();
    await see("Build the worker");
    const list = await run(`[...document.querySelectorAll("[data-slot=business-sidebar-row]")].map((r) => r.innerText.split("\\n")[0])`);
    assert(list.indexOf("infra") >= 0 && list.indexOf("infra") + 1 === list.indexOf("Build the worker"), list.join());
    assert.equal(list.filter((n) => n === "twodb").length, 1);
    assert.deepEqual(await Promise.all(["Choose a database", "Repair the sum", "Move the board", "A long and very long", "Build the worker", "Wait for the build"].map(marker)), ["Needs input", "Done, not seen yet", "Retrying", "Failed", "Working", "Sleeping"]);
    await picture(p("list"));
    // A closed folder shows what is most urgent in it. On a phone the menu stays open.
    await press("Collapse twodb");
    await until("its sessions being away", `!!${row("Choose a database")}.closest("[inert]")`);
    await until("its marker", `${row("twodb")}.querySelector("[data-slot=state-dot]")?.getAttribute("aria-label") === "Needs input"`);
    await run(`${row("twodb")}.querySelector("button").click()`);
    await until("the sessions being there again", `!${row("Repair the sum")}.closest("[inert]")`);

    // The buttons of a folder: always there without a pointer, and else under it.
    assert.equal(await run(`${row("twodb")}.querySelector("[aria-label='New session in twodb']")?.checkVisibility({ opacityProperty: true }) ?? false`), phone);
    // The name in the list is only a name.
    await below("Menu of twodb");
    await press("Edit");
    await type("Display name", "The base");
    await picture(p("folder-edit"));
    await press("Save");
    await until("the new name", `!!${row("The base")} && !${row("twodb")}`);
    assert.deepEqual(await run(`({ name: host.hub.all.folders[0].folder.name, title: host.hub.all.folders[0].folder.title })`), { name: "twodb", title: "The base" });
    await below("Menu of The base");
    await press("Edit");
    await type("Display name", "twodb");
    await press("Save");
    await until("the old name", `!!${row("twodb")} && host.hub.all.folders[0].folder.title === null`);
    // What counts only here.
    await below("Configure twodb");
    await see("/home/me/twodb");
    await see("All MCP servers of the workspace count everywhere");
    await choose("Work", "Home");
    await run(`document.querySelector("[aria-label='Remove deploy']").click()`);
    await picture(p("folder-configure"));
    await press("Save");
    await until("both being saved", `host.hub.all.folders[0].space === "sp2" && !host.hub.all.skills[1].scopes.some((s) => s.id === "f1") && host.hub.all.skills[1].scopes.length === 2`);
    // Tags decide the order in a folder.
    const order = () => run(`[...document.querySelectorAll("[data-slot=business-sidebar-row]")].map((r) => r.innerText.split("\\n").filter((t) => t.trim().length > 2)[0])`);
    const tag = async (session, name) => {
      await below(`Menu of ${session}`);
      await run(`(async () => { for (let i = 0; i < 40; i++) { const o = [...document.querySelectorAll("[role=menuitemradio]")].find((o) => o.innerText.startsWith(${JSON.stringify(name)})); if (o) return o.click(); await new Promise((r) => setTimeout(r, 50)); } throw new Error("no tag"); })()`);
    };
    await tag("Choose a database", "Hold");
    await tag("Repair the sum", "In progress");
    await until("the badges", `document.querySelectorAll("[aria-label^='Tag: ']").length === 2`);
    const tagged = await order();
    assert(tagged.indexOf("Repair the sum") < tagged.indexOf("Choose a database") && tagged.indexOf("Move the board") < tagged.indexOf("Repair the sum"), tagged.join());
    await picture(p("tags"));
    await tag("Choose a database", "None");
    await tag("Repair the sum", "None");
    await until("no badges", `!document.querySelector("[aria-label^='Tag: ']")`);

    // A new one is not behind the menu.
    if (phone) {
      await press("New session");
      await see("Say what the agent should do");
      await until("the menu being closed", `!!document.querySelector("[aria-label='Show menu']") && document.querySelector("[role=combobox][aria-label=Agent]").contains((() => { const r = document.querySelector("[role=combobox][aria-label=Agent]").getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); })())`);
      await menu();
    }

    // In a folder of the list, which is then chosen.
    await below("New session in infra");
    await until("the folder being chosen", `document.querySelector("[role=combobox][aria-label=Folder]")?.textContent.includes("infra")`);
    await menu();

    // A conversation.
    await run(`[...document.querySelectorAll("[data-slot=business-sidebar-row]")].find((r) => r.innerText.includes("Repair the sum")).querySelector("button").click()`);
    await at("/s/w1/talk");
    await see("It is repaired, and all tests pass.");
    assert.equal(await run(`!!document.querySelector("input[capture=environment][accept='image/*']")`), phone);
    assert(!(await run(`!!document.querySelector("[role=log] img")`)), "text of an agent is no HTML");
    await see("Read 2 files, searched 1 time");
    await see("The model was asked again");
    await until("it being seen", `divine.sessions.get("talk").seen === 15`);
    await picture(p("chat"));
    await run(`[...document.querySelectorAll("[data-slot=step] button")].find((b) => b.textContent.includes("Changes src/main.rs")).click()`);
    await see("for i in 0..n {");
    await run(`[...document.querySelectorAll("[data-slot=step] button")].find((b) => b.textContent.includes("cargo test")).click()`);
    await see("ok. 12 passed");
    await picture(p("chat-open"));

    // Commands and files.
    await write("/re");
    await until("the commands", `[...document.querySelectorAll("[role=option]")].map((o) => o.innerText).join().includes("/review")`);
    // The list lies on the chat, as it should.
    await picture(p("commands")).catch((e) => {
      if (!e.message.split("; ").every((w) => w.includes(" lies on "))) throw e;
    });
    await key("Enter");
    await until("the hint", `document.querySelector("[data-slot=composer]").innerText.includes("what to look at")`);
    await write("@main");
    await until("the files", `document.querySelector("[role=option]")?.innerText.includes("src/main.rs")`);
    await key("Enter");
    await write("and @home");
    await key("Escape");
    await press("Send");
    await until("the message being sent", `divine.asked.some((a) => a.method === "worker.session.prompt")`);
    assert.deepEqual((await asked("session.prompt"))[0].parts, [{ type: "text", text: "/review " }, { type: "file", path: "src/main.rs" }, { type: "text", text: " and @home" }]);

    // While it works: live text, and the next message waits.
    await run(`divine.live("talk", "m9", "I am **writing"); divine.live("talk", "m9", "** this")`);
    await see("I am writing this");
    await write("Then this");
    await press("Send after this");
    await see("Waits");
    await press("Change this message");
    await until("the text being back", `document.querySelector("[data-slot=composer] textarea").value === "Then this"`);
    await write(" as well");
    await press("Save the message");
    await until("the changed message", `divine.sessions.get("talk").queue[0].parts[0].text === "Then this as well"`);
    // What lies behind the button to the end is not to be judged.
    await run(`document.querySelector("[aria-label='To the end']")?.click()`);
    await until("the end", `!document.querySelector("[aria-label='To the end']")`);
    await picture(p("waits"));
    await press("Remove this message");
    await gone("Then this as well");
    // The connection is lost for a while.
    await run(`divine.up = false; divine.cut()`);
    await see("The worker cannot be reached.");
    await run(`divine.logs.get("talk").push({ type: "text", of: "m9", text: "Written meanwhile" }); divine.up = true`);
    await see("Written meanwhile");
    await gone("The worker cannot be reached.");
    await gone("I am writing this");
    await press("Stop");
    await see("Stopped");

    // A question.
    await run(`divine.change("busy", { status: "working" })`);
    await open("/s/w1/asks");
    await see("Question 1 of 2");
    await gone("What else is needed?");
    await picture(p("question"));
    // It cannot go on without an answer.
    await press("Next");
    await see("Choose an answer, or skip the question.");
    await press("SQLite", "[role=radio]");
    await press("Postgres", "[role=radio]");
    await press("Next");
    await see("Question 2 of 2");
    await press("Back");
    await until("the first answer being kept", `document.querySelector("[role=radio][aria-checked=true]")?.textContent === "Postgres"`);
    await press("Next");
    await press("Backup", "[role=checkbox]");
    await press("Search", "[role=checkbox]");
    // It stays when one goes away and comes back.
    await run(`history.pushState({}, "", "/archive"); dispatchEvent(new PopStateEvent("popstate"))`);
    await see("Sessions that you put away.");
    await run(`history.back()`);
    await see("Question 2 of 2");
    await until("the answers being kept", `document.querySelectorAll("[role=checkbox][aria-checked=true]").length === 2`);
    assert.equal((await asked("session.answer")).length, 0);
    await press("Answer");
    await see("Answered by Mac");
    assert.deepEqual((await asked("session.answer"))[0].answers, [{ field: "question_0", chosen: ["Postgres"], own: "" }, { field: "question_1", chosen: ["Backup", "Search"], own: "" }]);

    // The plan is not in the chat, but beside it.
    await open("/s/w1/busy");
    await see("Plan updated, 1 of 3 done");
    assert(!(await run(`[...document.querySelectorAll("[role=log] *")].some((e) => !e.children.length && e.textContent === "Write the parts" && !e.closest("[inert]") && e.checkVisibility({ opacityProperty: true }))`)));
    await picture(p("plan-note"));
    await press("Show plan");
    await at("/s/w1/busy/info");
    await until("the plan", `[...document.querySelectorAll("[data-slot=plan-task]")].map((t) => t.dataset.status).join() === "in_progress,pending,completed"`);
    await see("Repair the sum");
    // And how much of the account is used, in three colours.
    await see("Agent quota");
    await until("the gauges", `document.querySelectorAll("[aria-label='Agent quota'] [role=meter]").length === 3`);
    await see("Resets");
    await picture(p("info"));
    await run(`divine.quota = { ...divine.quota, limits: [{ name: "Balance", unit: "usd", used: null, limit: null, left: 12.5, resets: null }] }; divine.change("busy", { status: "sleeping" })`);
    await see("$12.50 left");
    await run(`divine.quota = null; divine.change("busy", { status: "working" })`);
    await see("The provider of this model does not tell its quota.");
    // A worker from before tells nothing of this, and has no tags.
    await run(`divine.old = true; divine.change("busy", { status: "sleeping", tag: undefined })`);
    await see("The worker on divine is too old for this.");
    await press("Hide the tools");
    await at("/s/w1/busy");
    await gone("Agent quota");
    await press("More");
    await until("why there are no tags", `/tags need a newer worker on divine/i.test(document.querySelector("[role=menu]")?.innerText)`);
    await key("Escape");
    await run(`divine.old = false; divine.change("busy", { status: "working", tag: null })`);
    // Hidden, it stays so for the others too.
    await open("/s/w1/talk");
    await see("It is repaired");
    await gone("Agent quota");
    await press("Show the tools");
    await at("/s/w1/talk/info");
    await see("Agent quota");

    // A new session: a folder is looked for with the keyboard, and Enter never ends the dialog.
    await open("/");
    await see("Needs you");
    await see("Which database?");
    await picture(p("new"));
    await press("Browse…");
    await see("notes");
    await type("Folder", "~/missing");
    await key("Enter");
    await see("There is no such folder.");
    await type("Folder", "~/");
    await key("Enter");
    await see("notes");
    await picture(p("browse"));
    await press("notes");
    await see("There are no folders in notes.");
    assert.equal((await asked("folder.add")).length, 0);
    await press("Use notes");
    await until("the folder being chosen", `document.querySelector("[role=combobox][aria-label=Folder]")?.textContent.includes("notes")`);
    await write("/re");
    await until("the commands", `[...document.querySelectorAll("[role=option]")].map((o) => o.innerText).join().includes("/review")`);
    await run(`document.querySelector("[data-slot=composer] textarea").select()`);
    await cdp("Input.insertText", { text: "Sort the notes" });
    // It is new, so its space is asked for.
    await see("notes is new here. Its space decides");
    await until("no start without a space", `[...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === "Start").disabled`);
    await picture(p("space"));
    await choose("Choose a space", "Home");
    await press("Start");
    await until("the new session", `location.pathname.startsWith("/s/w1/s")`);
    await see("Sort the notes");
    assert.deepEqual(await run(`divine.asked.filter((a) => a.method === "worker.session.create").map((a) => a.params)`), [{ agent: "decode", folder: "/home/me/notes", options: [["model", "a"]], space: "sp2" }]);
    assert.equal(await run(`divine.asked.filter((a) => a.method === "worker.session.prompt").at(-1).params.parts[0].text`), "Sort the notes");
    await picture(p("started"));

    // What happens elsewhere is told, except for the open one.
    await run(`divine.log("busy", { type: "end", status: "done", why: null }); divine.change("busy", { status: "done", about: null })`);
    await until("a notice", `host.told.includes("Build the worker: Is done")`);

    // The parts beside a session.
    await open("/s/w1/talk");
    await see("It is repaired");
    if (phone) await press("Show the tools");
    else await see("Agent quota");
    await press("Changes", "[role=tab]");
    await at("/s/w1/talk/changes");
    await see("my notes.md");
    assert.equal(await run(`document.querySelectorAll("[role=tab]").length`), 8);
    await press("src/main.rs", "[data-slot=button]");
    await see('println!("hi {name}");');
    await picture(p("changes"));
    await press("Commit all");
    await type("Message", "Repair the sum");
    await press("Commit");
    await until("the commit", `divine.asked.some((a) => a.method === "worker.git.commit" && a.params.files.length === 2)`);
    await gone("Commit 2 files");
    await open("/s/w1/talk/runs");
    await see("Nothing runs");
    await press("New terminal");
    await until("the terminal", `document.querySelector(".xterm-rows")?.textContent.includes("running 12 tests")`);
    await until("the focus", `document.activeElement.classList.contains("xterm-helper-textarea")`);
    await cdp("Input.insertText", { text: "ls" });
    await until("the typed text", `divine.asked.some((a) => a.method === "worker.run.write" && a.params.text === "ls") && document.querySelector(".xterm-rows").textContent.includes("ls")`);
    // The keys that the keyboard of a phone does not have.
    assert.equal(await run(`!!document.querySelector("[role=toolbar][aria-label=Keys]")`), phone);
    if (phone) {
      const wrote = (text) => until(`${JSON.stringify(text)} written`, `divine.asked.filter((a) => a.method === "worker.run.write").at(-1).params.text === ${JSON.stringify(text)}`);
      await press("Escape");
      await wrote("\x1b");
      await press("Up");
      await wrote("\x1b[A");
      await press("Ctrl");
      await cdp("Input.insertText", { text: "c" });
      await wrote("\x03");
      await cdp("Input.insertText", { text: "c" });
      await wrote("c");
      assert(await run(`document.activeElement.classList.contains("xterm-helper-textarea")`), "the keyboard would close");
      // As the keyboard of a phone does it, also when the page is busy and the letter comes late. Then a word that is put together.
      const typed = () => run(`divine.asked.filter((a) => a.method === "worker.run.write").map((a) => a.params.text).join("")`);
      const start = (await typed()).length;
      await run(`(async () => {
        const f = document.activeElement;
        const put = (inputType, data, value) => (f.dispatchEvent(new InputEvent("beforeinput", { data, inputType, bubbles: true, composed: true })), (f.value = value), f.dispatchEvent(new InputEvent("input", { data, inputType, bubbles: true, composed: true })));
        const key = () => f.dispatchEvent(new KeyboardEvent("keydown", { key: "Unidentified", keyCode: 229, bubbles: true }));
        f.value = "";
        for (const [i, c] of [..."it is"].entries()) { key(); if (i % 2) await new Promise((ok) => setTimeout(ok, 5)); put("insertText", c, f.value + c); }
        put("insertText", " so", f.value + " so");
        key(); put("deleteContentBackward", null, f.value.slice(0, -1));
        put("insertReplacementText", "his", "his is s");
      })()`);
      const wanted = "it is so\x7f" + "\x7f".repeat(7) + "his is s";
      await until("what was typed", `divine.asked.filter((a) => a.method === "worker.run.write").map((a) => a.params.text).join("").slice(${start}).length >= ${wanted.length}`);
      assert.equal((await typed()).slice(start), wanted);
      await cdp("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
      await cdp("Input.insertText", { text: "你" });
      await until("the word", `divine.asked.filter((a) => a.method === "worker.run.write").at(-1).params.text.endsWith("你")`);
      assert.equal((await typed()).slice(start), wanted + "你");
    }
    await picture(p("terminal"));
    await open("/s/w1/talk/editor?installs");
    await until("how far it is", `document.querySelector("[aria-label=Tools] [role=meter]")?.getAttribute("aria-valuenow") === "25"`);
    await see("56 of 224 MB");
    await picture(p("editor-installs"));
    await see("Unpacking");
    await until("the editor", `document.querySelector("iframe")?.src.includes("%2Fhome%2Fme%2Ftwodb") && !document.querySelector("[aria-busy=true] iframe")`);
    assert(await run(`(() => { const f = document.querySelector("iframe").getBoundingClientRect(); return f.width > 300 && f.height > 300; })()`), "it has no room");
    await picture(p("editor"));
    await press("In the browser");
    await until("the page", `host.pages.at(-1)?.startsWith("data:text/html")`);
    await open("/s/w1/talk/notes");
    await until("the notes", `!!document.querySelector("textarea[aria-label=Notes]:not([disabled])")`);
    await run(`document.querySelector("textarea[aria-label=Notes]").focus()`);
    await cdp("Input.insertText", { text: "Ask Anna" });
    await see("Saved");
    await until("the saved notes", `divine.notes.get("talk").text === "Ask Anna"`);
    await run(`divine.notes.set("talk", { text: "From the phone", version: 7 }); document.querySelector("textarea[aria-label=Notes]").focus()`);
    await cdp("Input.insertText", { text: "!" });
    await see("These notes were changed on another device.");
    await picture(p("notes"));
    await press("Save mine");
    await until("mine being saved", `divine.notes.get("talk").version === 8 && divine.notes.get("talk").text.includes("Ask Anna")`);
    await open("/s/w1/talk/pokes");
    await press("New poke");
    await type("Message to the agent", "Is it green?");
    await picture(p("new-poke"));
    await press("Add");
    await see("Is it green?");
    await picture(p("pokes"));
    await open("/s/w1/talk/checkpoints");
    await press("Go back");
    await see("Other sessions worked in this folder since then.");
    await picture(p("checkpoint"));
    await press("Go back");
    await see("The files are as they were.");
    await open("/s/w1/talk/inspector");
    await run(`(async () => { while (!document.querySelector("[aria-label=Requests] button")) await new Promise((r) => setTimeout(r, 50)); document.querySelector("[aria-label=Requests] button").click(); })()`);
    await see('"model": "opus"');
    await picture(p("inspector"));

    // A sub-agent is only to be read.
    await open("/s/w1/child");
    await see("There are none.");
    await see("Only the agent above writes to it.");
    assert(!(await run(`!!document.querySelector("[data-slot=composer]")`)));
    await (phone ? press("Back to Repair the sum") : press("Repair the sum", "[aria-label='Where you are'] a"));
    await at("/s/w1/talk");

    // The menu of a session.
    await press("More");
    await picture(p("menu"));
    await press("Archive");
    await at("/");
    await open("/archive");
    await see("From long ago");
    await picture(p("archive"));
    await open("/s/w1/broken");
    await see("Failed: The model cannot be reached");
    await press("More");
    await press("Delete");
    await see("Delete this session?");
    await press("Delete");
    await at("/");

    // Settings.
    await open("/settings");
    await picture(p("settings"));
    for (const [page, text] of Object.entries({ you: "Away mode", workers: "Runs commands", "workers/w1": "Not signed in to TwoDB", folders: "/home/me/twodb on divine", instructions: "Every agent gets this", prompts: "tidy", skills: "release", servers: "Secret missing", agents: "reviewer", memory: "How to deploy" })) {
      await open("/settings/" + page);
      await see(text);
      await picture(p("settings-" + page.replace("/", "-")));
    }
    await open("/settings/prompts");
    await press("New prompt");
    await type("Name", "My Prompt!");
    await type("Text", "Do it");
    await picture(p("prompt"));
    await press("Create");
    await see("my-prompt");
    await press("New prompt");
    await type("Name", "tidy");
    await type("Text", "x");
    await press("Create");
    await see("There is already one with this name.");
    await press("Cancel");
    await press("my-prompt");
    await see("Edit my-prompt");
    await press("Delete");
    await see("Delete “my-prompt”?");
    await press("Delete");
    await gone("my-prompt");
    await open("/settings/servers");
    await press("context7");
    await see("Edit context7");
    await picture(p("server"));
    await press("1 without a value");
    await see("Secrets of context7");
    await type("Value", "secret");
    await press("Save");
    await gone("Used, but without a value");
    await picture(p("secrets"));
    await open("/settings/skills");
    await press("release");
    await press("Show the files");
    await press("Edit scripts/check.py");
    await see("Can be run as a program");
    await picture(p("skill-file"));

    // For whom something is. A folder of somebody else stays in the list when it is saved.
    const saved = (kind, name) => run(`host.hub.all.${kind}.find((x) => x.name === ${JSON.stringify(name)})`);
    const toggle = async (label, option) => {
      await run(`[...document.querySelectorAll('[data-slot=multi-select]')].find((m) => m.getAttribute('aria-label').startsWith(${JSON.stringify(label)})).click()`);
      await until(option, `[...document.querySelectorAll("[role=option]")].some((o) => o.textContent.includes(${JSON.stringify(option)}))`);
      await run(`[...document.querySelectorAll("[role=option]")].find((o) => o.textContent.includes(${JSON.stringify(option)})).click()`);
      await key("Escape");
      await until("the list being closed", `!document.querySelector("[role=option]")`);
    };
    await open("/settings/skills");
    await see("Work and 2 more");
    await choose("In all places", "twodb, divine");
    await gone("When a version is released");
    await see("With Komodo");
    await picture(p("scopes-filter"));
    await choose("twodb, divine", "In all places");
    await press("deploy");
    await see("twodb, divine");
    await see("Another folder");
    await see("the worker there is too old for this");
    assert(!(await run(`document.body.innerText.includes("Also for other agents")`)), "not for a folder");
    await toggle("Places", "Sort the mail");
    await picture(p("scopes"));
    await press("Save");
    await see("Work and 3 more");
    assert.deepEqual((await saved("skills", "deploy")).scopes, [{ kind: "space", id: "sp1" }, { kind: "folder", id: "f1" }, { kind: "folder", id: "of-bob" }, { kind: "agent", name: "kinetic/1" }]);
    await press("release");
    await run(`document.querySelector("#others").click()`);
    await see("so they also have it in a terminal");
    await choose("Everywhere", "Only in some places");
    await see("Choose at least one.");
    assert(await run(`[...document.querySelectorAll("button")].find((b) => b.type === "submit" && b.textContent.includes("Save")).disabled`), "no place at all");
    await toggle("Places", "Work");
    await see("They get it in sessions of Decode in these spaces.");
    await toggle("Places", "reviewer");
    await gone("Also for other agents");
    await press("Save");
    await until("it being saved", `host.hub.all.skills.find((s) => s.name === "release").scopes?.length === 2`);
    assert.equal((await saved("skills", "release")).for_others, false);
    // What is only for a sub-agent, and what it has in place of that of its parent.
    await run(`history.pushState({}, "", "/settings/agents"); dispatchEvent(new PopStateEvent("popstate", { state: {} }))`);
    await press("reviewer");
    await see("Always there: release.");
    await choose("The same as the agent that starts it", "Only these");
    await toggle("Skills it has instead", "deploy");
    await choose("The same as the agent that starts it", "Only these");
    await picture(p("subagent"));
    await press("Save");
    await until("it being saved", `host.hub.all.subagents[0].mcp_servers?.length === 0`);
    assert.deepEqual((await saved("subagents", "reviewer")).skills, ["s2"]);

    // What only this user has for Nora.
    await open("/settings/nora");
    await see("travel");
    await picture(p("nora"));
    await press("Change travel");
    await type("When to use it", "For all trips");
    await key("Escape");
    await see("Your changes are not saved.");
    await picture(p("nora-skill"));
    await press("Save");
    await see("For all trips");
    await run(`document.querySelector("[aria-label='Nora uses release']").click()`);
    await until("it being off", `document.querySelector("[aria-label='Nora uses release']").getAttribute("aria-checked") === "false"`);
    await press("New server");
    await type("Name", "notes");
    await type("Address", "https://example.com/mcp");
    await type("Headers", "Authorization: Bearer ${KEY}");
    await press("Save");
    await see("Secret missing");
    await press("Secrets of notes");
    await type("Value", "abc");
    await press("Save");
    await gone("Used, but without a value");
    await press("Close");
    await gone("Secret missing");

    // A worker without commands.
    await open("/new?worker=w2");
    await see("Commands are switched off on this worker.");
    await write("Read the notes");
    await press("Start");
    await until("the new session", `location.pathname.startsWith("/s/w2/")`);
    if (!phone) assert(!(await run(`!!document.querySelector("[aria-label='Terminal and jobs']")`)));

    // What another app gave waits for a session, and is then written there once.
    await open("/s/w1/talk");
    await see("It is repaired, and all tests pass.");
    await run(`giveToDecode({ text: "Not for this one", files: [] })`);
    await new Promise((ok) => setTimeout(ok, 300));
    assert.equal(await run(`document.querySelector("[data-slot=composer] textarea").value`), "");
    await open("/");
    await see("Say what the agent should do");
    await run(`giveToDecode({ text: "Look at this", files: [new File(["x"], "photo.jpg", { type: "image/jpeg" })] })`);
    await see("Choose the session for a text and photo.jpg in the menu, or start a new one.");
    await picture(p("given"));
    await menu();
    await run(`${row("Repair the sum")}.querySelector("button").click()`);
    await at("/s/w1/talk");
    await until("the text", `document.querySelector("[data-slot=composer] textarea").value.includes("Look at this")`);
    await see("photo.jpg");
    await gone("Choose the session for");

    // Without a worker.
    await open("/?none");
    await see("Add a machine");
    await see("not on this phone");
    await picture(p("no-worker"));

    // At night.
    await dark(true);
    for (const page of ["/s/w1/asks", "/s/w1/talk/changes", "/settings/servers", "/new"]) {
      await open(page);
      await see({ "/s/w1/asks": "Add storage", "/s/w1/talk/changes": "my notes.md", "/settings/servers": "context7", "/new": "Needs you" }[page]);
      if (page.endsWith("changes")) {
        await press("src/main.rs", "[data-slot=button]");
        await see('println!("hi {name}");');
      }
      await picture(p("dark" + page.replaceAll("/", "-")));
    }
  },
  { width, strict: true },
);
