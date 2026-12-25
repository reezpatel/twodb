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
    const menu = async () => phone && press("Menu");

    // The list, in its order.
    await open("/");
    await see("Choose a session");
    await until("the number in the title", `document.title === "(2) Decode"`);
    await menu();
    await see("WAITING FOR YOU");
    const list = await run(`[...document.querySelectorAll("[data-slot=business-sidebar-row]")].map((r) => r.innerText.split("\\n")[0]).slice(0, 5)`);
    assert.deepEqual([list[0], list[3], list[4]], ["Choose a database", "Repair the sum", "A long and very long title that does not fit into the list at the side of the window"]);
    await picture(p("list"));

    // A conversation.
    await press("Repair the sum");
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
    await see("The agent has 2 questions");
    await picture(p("question"));
    await press("SQLite", "[role=radio]");
    await press("Postgres", "[role=radio]");
    await press("Backup", "[role=checkbox]");
    await press("Search", "[role=checkbox]");
    // It stays when one goes away and comes back.
    await run(`history.pushState({}, "", "/new"); dispatchEvent(new PopStateEvent("popstate"))`);
    await see("Choose where the agent works.");
    await run(`history.back()`);
    await until("the answer being kept", `document.querySelector("[role=radio][aria-checked=true]")?.textContent === "Postgres"`);
    await press("Answer");
    await see("Answered by Mac");
    assert.deepEqual((await asked("session.answer"))[0].answers, [{ field: "question_0", chosen: ["Postgres"], own: "" }, { field: "question_1", chosen: ["Backup", "Search"], own: "" }]);

    // A new session.
    await open("/new");
    await see("New session");
    await picture(p("new"));
    await press("Start");
    await until("the new session", `location.pathname.startsWith("/s/w1/s")`);
    await see("Works in twodb");
    await picture(p("empty"));

    // What happens elsewhere is told, except for the open one.
    await run(`divine.log("busy", { type: "end", status: "done", why: null }); divine.change("busy", { status: "done", about: null })`);
    await until("a notice", `host.told.includes("Build the worker: Is done")`);

    // The parts beside a session.
    const part = async (name) => {
      if (phone) {
        await press("More");
        await press(name);
      } else await press(name);
    };
    await open("/s/w1/talk");
    await see("It is repaired");
    await part("Changes");
    await see("docs/my notes.md");
    await press("src/main.rs", "[data-slot=button]");
    await see('println!("hi {name}");');
    await see("Repair the sum");
    await picture(p("changes"));
    await press("Commit all");
    await type("Message", "Repair the sum");
    await press("Commit");
    await until("the commit", `divine.asked.some((a) => a.method === "worker.git.commit" && a.params.files.length === 2)`);
    await gone("Commit 2 files");
    await open("/s/w1/talk/runs");
    await see("Nothing runs");
    await press("Terminal");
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
    await until("how far it is", `document.querySelector("[role=meter]")?.getAttribute("aria-valuenow") === "25"`);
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
    assert(!(await run(`!!document.querySelector("[data-slot=composer]")`)));
    await press("Back to the agent above");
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
    for (const [page, text] of Object.entries({ you: "Away mode", workers: "Not signed in to TwoDB.", folders: "/home/me/twodb on divine", instructions: "Every agent gets this", prompts: "tidy", skills: "release", servers: "Without a value: TOKEN", agents: "reviewer", memory: "How to deploy" })) {
      await open("/settings/" + page);
      await see(text);
      await picture(p("settings-" + page));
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
    await press("Delete my-prompt");
    await press("Delete");
    await gone("my-prompt");
    await open("/settings/servers");
    await press("Edit context7");
    await picture(p("server"));
    await press("Cancel");
    await press("Secrets of context7");
    await type("Value", "secret");
    await press("Save");
    await gone("Used, but without a value");
    await picture(p("secrets"));
    await open("/settings/skills");
    await press("Files of release");
    await press("Edit scripts/check.py");
    await see("Can be run as a program");
    await picture(p("skill-file"));

    // A worker without commands.
    await open("/new?worker=w2");
    await see("Commands are switched off on this worker.");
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
    await see("Choose a session");
    await run(`giveToDecode({ text: "Look at this", files: [new File(["x"], "photo.jpg", { type: "image/jpeg" })] })`);
    await see("Choose the session for a text and photo.jpg, or start a new one.");
    await picture(p("given"));
    await menu();
    await press("Repair the sum");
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
      await see({ "/s/w1/asks": "Add storage", "/s/w1/talk/changes": "docs/my notes.md", "/settings/servers": "context7", "/new": "Folder" }[page]);
      if (page.endsWith("changes")) {
        await press("src/main.rs", "[data-slot=button]");
        await see('println!("hi {name}");');
      }
      await picture(p("dark" + page.replaceAll("/", "-")));
    }
  },
  { width, strict: true },
);
