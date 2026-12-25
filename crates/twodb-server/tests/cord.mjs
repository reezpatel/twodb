// Writing, reading, answering and files between two people with the real plugin. Started by cord.rs.
import { browser } from "./browser.mjs";
import { LIKE_A_COMPUTER, two } from "./cord_tools.mjs";

await browser(async (b) => {
  const { asha, ben, users } = await two(b);
  const { js, same, wait } = asha;

  // Nobody has written yet. A chat with Ben.
  await asha.see("No chats yet");
  await asha.press("New chat", "main button, [data-pane=list] button");
  await asha.see("With the members of Asha Rao's workspace");
  await asha.click("Ben", `[...document.querySelectorAll("[role=dialog] [data-slot=open-row]")].find((x) => x.textContent.includes("Ben Okri"))?.querySelector("button")`);
  await asha.until("the empty chat", `document.body.innerText.includes("Write the first message.")`);
  await asha.see("online");
  await asha.write("Hello **Ben**, _look_ at `this`");
  await asha.sees("Hello Ben, look at this");
  same("marks", await asha.run(`[...${asha.bubble("Hello Ben")}.querySelectorAll("strong, em, code")].map((e) => e.tagName)`), ["STRONG", "EM", "CODE"]);
  await asha.isRead("Hello Ben", "Arrived");

  // Ben sees it in his list at once, with a number, in the title too.
  await ben.until("one new message in the list", `${ben.row("Asha Rao")}?.innerText.includes("Hello Ben, look at this") && ${ben.row("Asha Rao")}.dataset.unread`);
  await ben.until("the title", `document.title === "(1) Cord"`);
  await ben.openChat("Asha Rao");
  await ben.sees("Hello Ben, look at this");
  await asha.isRead("Hello Ben");
  await ben.until("nothing new any more", `!${ben.row("Asha Rao")}.dataset.unread && document.title === "Cord"`);

  // Typing is shown, in the chat and in the list, and ends with the message.
  await ben.write("I am wri", { send: false });
  await asha.see("Ben is typing…");
  await asha.until("typing in the list", `${asha.row("Ben Okri")}.innerText.includes("typing…")`);
  await ben.keys(["t", "i", "n", "g", "Enter"]);
  await asha.sees("I am writing");
  await asha.gone("is typing…");
  // Several lines are one message.
  await asha.write("one", { send: false });
  await asha.keys("Enter", 8);
  await b.cdp("Input.insertText", { text: "two" });
  await asha.keys("Enter");
  await ben.sees("two");
  same("in one bubble", (await ben.texts()).at(-1).replace(/\n+/g, " "), "one two");
  // Nothing but spaces is no message.
  await asha.write("   ");
  await wait(300);
  same("still three", (await asha.texts()).length, 3);
  await asha.run(`(() => { const f = ${asha.field}; f.focus(); f.select(); })()`);
  await asha.keys("Backspace");

  // Changing the last one with the arrow. What was begun before comes back afterwards. What HTML looks like stays text.
  await asha.write("not finished", { send: false });
  await asha.menu("Hello Ben", "Edit");
  await asha.see("Changing your message");
  same("its text", await asha.run(`${asha.field}.value`), "Hello **Ben**, _look_ at `this`");
  await asha.press("Stop changing");
  same("what was begun", await asha.run(`${asha.field}.value`), "not finished");
  await asha.run(`(() => { const f = ${asha.field}; f.focus(); f.select(); })()`);
  await asha.keys("Backspace");
  await asha.keys("ArrowUp");
  await asha.see("Changing your message");
  await asha.keys("Escape");
  await asha.gone("Changing your message");
  same("empty again", await asha.run(`${asha.field}.value`), "");
  await asha.keys("ArrowUp");
  await asha.run(`${asha.field}.select()`);
  await b.cdp("Input.insertText", { text: "<img src=x onerror=alert(1)> three" });
  await asha.keys("Enter");
  await ben.sees("<img src=x onerror=alert(1)> three");
  await ben.until("edited", `${ben.bubble("three")}.innerText.includes("edited")`);
  same("no picture from text", await ben.run(`document.querySelectorAll("img[src=x]").length`), 0);

  // Links: only safe ones, and they say nothing about where they come from.
  await asha.write("[good](https://example.org/a) [bad](javascript:alert(1)) [data](data:text/html,x)");
  await ben.sees("[bad](javascript:alert(1))");
  same("one link", await ben.run(`[...${ben.bubble("javascript:")}.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href"), a.rel, a.target])`), [["good", "https://example.org/a", "noopener noreferrer nofollow", "_blank"]]);

  // Quotes and reactions.
  await ben.tool("Hello Ben", "Quote");
  await ben.write("That is an answer");
  await asha.until("the quote", `${asha.bubble("That is an answer")}?.querySelector("[data-slot=quote-box]")?.innerText.includes("Hello Ben, look at this")`);
  await asha.click("the quote", `${asha.bubble("That is an answer")}.querySelector("[data-slot=quote-box] button")`);
  await asha.until("the quoted one is marked", `${asha.bubble("Hello Ben")}.dataset.marked`);
  await asha.menu("That is an answer");
  await asha.press("React with 👍", "[role=menuitem]");
  await ben.until("the reaction", `${ben.bubble("That is an answer")}.querySelector("[data-slot=reaction-chip]")?.getAttribute("aria-label") === "👍 1: Asha Rao"`);
  await ben.click("the same reaction", `${ben.bubble("That is an answer")}.querySelector("[data-slot=reaction-chip]")`);
  await asha.until("two thumbs", `${asha.bubble("That is an answer")}.querySelector("[data-slot=reaction-chip]")?.getAttribute("aria-label") === "👍 2: You, Ben Okri"`);
  await ben.click("it again", `${ben.bubble("That is an answer")}.querySelector("[data-slot=reaction-chip]")`);
  await asha.until("one thumb", `${asha.bubble("That is an answer")}.querySelector("[data-slot=reaction-chip]")?.getAttribute("aria-label") === "👍 1: You"`);
  // Any emoji, by its name.
  await ben.tool("Hello Ben", "React");
  await ben.until("the search for emoji", `!!document.querySelector("[role=dialog] input")`);
  await ben.run(`document.querySelector("[role=dialog] input").focus()`);
  await ben.cdp("Input.insertText", { text: "rocket" });
  await ben.until("the rocket", `[...document.querySelectorAll("[role=dialog] button")].some((x) => x.textContent.trim() === "🚀")`);
  await ben.click("the rocket", `[...document.querySelectorAll("[role=dialog] button")].find((x) => x.textContent.trim() === "🚀")`);
  await asha.until("the rocket", `${asha.bubble("Hello Ben")}.querySelector("[data-slot=reaction-chip]")?.getAttribute("aria-label") === "🚀 1: Ben Okri"`);

  // A thread beside the chat.
  await asha.tool("That is an answer", "Reply in thread");
  await asha.until("the thread", `document.querySelector("[data-pane=side] h1, [data-pane=side] h2")?.textContent === "Thread" && ${asha.bubble("That is an answer", "side")}`);
  await asha.write("Only in the thread", { pane: "side" });
  await asha.sees("Only in the thread", "side");
  await ben.until("one reply", `${ben.bubble("That is an answer")}.querySelector("[data-slot=thread-link]")?.innerText.includes("1 reply")`);
  await ben.until("one new", `${ben.bubble("That is an answer")}.querySelector("[data-slot=thread-link]").innerText.includes("1 new")`);
  same("not in the chat", (await ben.texts()).includes("Only in the thread"), false);
  await asha.press("Also send to the chat", "[role=checkbox]");
  await asha.write("In both", { pane: "side" });
  await ben.sees("In both");
  await ben.goTo("Threads");
  await ben.until("the thread in the list", `document.querySelector("[data-pane=main] [data-slot=open-row]")?.innerText.includes("That is an answer")`);
  await ben.click("the thread", `document.querySelector("[data-pane=main] [data-slot=open-row] button")`);
  await ben.sees("Only in the thread", "side");
  await ben.write("I see it", { pane: "side" });
  await asha.sees("I see it", "side");
  await asha.press("Do not follow this thread");
  await asha.has("Follow this thread");
  await asha.keys("Escape");
  await asha.until("the thread closing", `!document.querySelector("[data-pane=side]")`);
  await ben.keys("Escape");
  await ben.until("the thread closing", `!document.querySelector("[data-pane=side]")`);

  // Pictures: from memory while they are sent, then from the storage in a smaller size.
  const [one, two_] = [await asha.drawn(1600, 1000), await asha.drawn(600, 900, "#a30")];
  await asha.paste([["one.png", "image/png", one], ["two.png", "image/png", two_], ["notes.txt", "text/plain", Buffer.from("some notes").toString("base64")]]);
  await asha.see("notes.txt");
  await asha.write("Look at these");
  await ben.sees("Look at these");
  await ben.until("two pictures", `[...(${ben.bubble("Look at these")}?.querySelectorAll("img") ?? [])].filter((i) => i.complete && i.naturalWidth > 0 && i.src.startsWith("blob:")).length === 2`);
  await ben.until("the file", `${ben.bubble("Look at these")}.innerText.includes("notes.txt")`);
  same("a smaller one", await ben.run(`[...${ben.bubble("Look at these")}.querySelectorAll("img")].every((i) => i.naturalWidth < 1600)`), true);
  await ben.click("the first picture", `${ben.bubble("Look at these")}.querySelector("[data-slot=media-tile] button, [data-slot=media-tile]")`);
  await ben.until("the viewer", `document.querySelector("[data-slot=media-viewer]")?.innerText.includes("one.png") || document.querySelector("[data-slot=media-viewer]")?.getAttribute("aria-label")?.includes("one.png")`);
  await ben.keys(["ArrowRight"]).catch(() => {});
  await ben.keys("Escape");
  await ben.until("the viewer closing", `!document.querySelector("[data-slot=media-viewer]")`);

  // A recording, from the fake microphone of the browser.
  await b.cdp("Browser.grantPermissions", { permissions: ["audioCapture"], origin: new URL(asha.URL_START).origin }).catch(() => {});
  await asha.run(`(() => { const d = navigator.mediaDevices, ask = d.getUserMedia.bind(d); window.streams = []; d.getUserMedia = async (o) => { const s = await ask(o); streams.push(s); return s; }; })()`);
  await asha.press("Record a voice message");
  await asha.until("the clock", `document.querySelector("[data-slot=voice-recording] [role=timer]")?.textContent === "0:02"`);
  await asha.press("Send the recording");
  await ben.until("the recording", `!!document.querySelector("[data-pane=main] [data-slot=voice-player]")`);
  await ben.until("it can be played", `!document.querySelector("[data-slot=voice-player] [aria-label='Play the recording']")?.disabled`);
  await ben.press("Play the recording");
  await ben.until("it plays", `document.querySelector("[data-slot=voice-player]").dataset.state === "playing"`);
  await ben.until("it is over", `document.querySelector("[data-slot=voice-player]").dataset.state === "still"`);
  // Thrown away is not sent.
  const before = (await asha.call("cord.chat.get", { id: await asha.run(`location.pathname.split("/")[3]`) })).last.message.number;
  await asha.press("Record a voice message");
  await asha.until("the clock", `document.querySelector("[data-slot=voice-recording] [role=timer]")?.textContent === "0:01"`);
  await asha.press("Throw the recording away");
  await asha.until("the field again", asha.field);
  await wait(300);
  same("the microphone is off", await asha.run(`streams.map((s) => s.getTracks().every((t) => t.readyState === "ended"))`), [true, true]);
  same("nothing was sent", (await asha.call("cord.chat.get", { id: await asha.run(`location.pathname.split("/")[3]`) })).last.message.number, before);

  // Without a network: a notice, a clock, and it goes out by itself.
  await asha.offline(true);
  await asha.write("Written in a tunnel");
  await asha.isRead("Written in a tunnel", "Not sent yet");
  await asha.see("No connection.");
  await ben.write("While you were away");
  await wait(300);
  await asha.press("Try now");
  await wait(300);
  await asha.see("No connection.");
  // It connects again by itself.
  await asha.offline(false);
  await asha.gone("No connection.");
  await asha.sees("While you were away");
  await ben.sees("Written in a tunnel");
  await asha.isRead("Written in a tunnel");
  same("only once", (await ben.texts()).filter((x) => x === "Written in a tunnel").length, 1);

  // Pins, stars, deleting.
  await asha.menu("While you were away", "Pin for everybody");
  await ben.until("the pin above", `document.querySelector("[data-pane=main] [data-slot=banner]")?.innerText.includes("While you were away")`);
  await ben.see("Asha Rao pinned a message");
  await asha.menu("Hello Ben", "Star");
  await asha.until("the star", `${asha.bubble("Hello Ben")}.querySelector("[aria-label=Starred]")`);
  same("others do not see it", await ben.run(`!!${ben.bubble("Hello Ben")}.querySelector("[aria-label=Starred]")`), false);
  await asha.menu("While you were away");
  await asha.has("Details", "[role=menuitem]");
  same("not the messages of others", await asha.run(`[...document.querySelectorAll("[role=menuitem]")].some((x) => /Delete|Edit/.test(x.textContent))`), false);
  await asha.keys("Escape");
  await asha.menu("Written in a tunnel", "Delete for everybody");
  await asha.press("Delete for everybody", "[role=dialog] button");
  await ben.until("gone", `!${ben.bubble("Written in a tunnel")} && ${ben.bubble("This message was deleted")}`);

  // A long history: opens at the end, older ones come while going up, and newer ones on the way back.
  const chat = await asha.run(`location.pathname.split("/")[3]`);
  const id = (n) => { const all = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; let t = Date.now(), x = ""; for (let i = 0; i < 10; i++, t = Math.floor(t / 32)) x = all[t % 32] + x; for (let i = 0; i < 16; i++) x += all[Math.floor(Math.random() * 32)]; return x; };
  const cleo = await asha.second();
  const group = id();
  await asha.call("cord.chat.group", { id: group, title: "Long talk", members: [users.ben, cleo.user] });
  const send = (as, by, text) =>
    as("cord.message.send", { attachments: [], message: { id: id(), chat_id: group, sender_id: by, kind: "text", text, thread_id: null, also_in_chat: false, quote_id: null, forwarded: false, via: null, call_id: null, notice: null, sent_at: Date.now(), edited_at: null, deleted_at: null, number: null } });
  // Each may send 60 in a minute.
  for (let n = 1; n <= 150; n++) await send(...[[asha.call, users.asha], [ben.call, users.ben], [cleo, cleo.user]][n % 3], `Line ${n}`);
  await ben.openChat("Long talk");
  await ben.sees("Line 1");
  await ben.until("it opens at the first new one", `document.body.innerText.includes("New messages")`);
  await ben.until("a way to the end", `!!byName("button", "To the newest message") || !!document.querySelector("[data-slot=message-scroller] button[aria-label*='ewest']")`);
  await ben.click("the way to the end", `document.querySelector("[data-slot=message-scroller] button[aria-label*='ewest']")`);
  await ben.sees("Line 150");
  await ben.until("all is read", `!${ben.row("Long talk")}.dataset.unread`);
  const top = `document.querySelector("[data-slot=message-scroller] [role=log], [data-slot=message-scroller] > div")`;
  await asha.openChat("Long talk");
  await asha.until("it opens at the first new one", `document.body.innerText.includes("New messages")`);
  await asha.click("the way to the end", `document.querySelector("[data-slot=message-scroller] button[aria-label*='ewest']")`);
  await asha.sees("Line 150");
  // What is read stays where it is while older ones come in above it.
  const first = `[...document.querySelectorAll("[data-pane=main] [data-slot=message-bubble]")].find((m) => m.getBoundingClientRect().top > document.querySelector("[role=log]").getBoundingClientRect().top)`;
  // Also while the user goes on scrolling, a little in each millisecond: the text moves exactly as far as it was scrolled.
  const moved = await asha.run(`(async () => { const l = ${top}, all = () => [...document.querySelectorAll("[data-pane=main] [data-slot=message-bubble]")]; const count = all().length; l.scrollTop = 900; const m = ${first}; const [text, at] = [m.innerText, m.getBoundingClientRect().top];
    let by = 0; for (let i = 0; i < 700 && (i < 300 || all().length === count); i++) { if (l.scrollTop >= 1) l.scrollTop -= 1, by++; await new Promise((ok) => { const c = new MessageChannel(); c.port1.onmessage = ok; setTimeout(() => c.port2.postMessage(0), 1); }); }
    await new Promise((ok) => setTimeout(ok, 200)); return [all().length > count, Math.round(all().find((m) => m.innerText === text).getBoundingClientRect().top - at - by)]; })()`);
  same("older ones came, and nothing jumped", moved, [true, 0]);
  for (let i = 0; i < 60 && !(await asha.run(`!!${asha.bubble("Line 1\n")} || [...document.querySelectorAll("[data-slot=markdown]")].some((m) => m.innerText.trim() === "Line 1")`)); i++) {
    await asha.run(`${top}.scrollTop = 0`);
    await wait(120);
  }
  same("from the start", (await asha.texts())[0], "Line 1");
  same("without holes", await asha.run(`(() => { const n = [...document.querySelectorAll("[data-pane=main] [data-slot=markdown]")].map((m) => Number(m.innerText.match(/\\d+/)[0])); return n.every((x, i) => x === n[0] + i); })()`), true);
  // Somebody writes while the user reads old messages: nothing moves, and the button says that there is something.
  const place = await asha.run(`${top}.scrollTop`);
  await ben.write("Something new");
  await asha.until("the button with a number", `document.querySelector("[data-slot=message-scroller] button[aria-label*='ewest']")?.innerText.includes("1")`);
  same("the place stays", Math.abs((await asha.run(`${top}.scrollTop`)) - place) < 3, true);
  await asha.click("to the end", `document.querySelector("[data-slot=message-scroller] button[aria-label*='ewest']")`);
  await asha.sees("Something new");
  // Search goes to the place of a message far away.
  await asha.keys("k", 2);
  await asha.until("the search", `location.pathname === "/cord/search"`);
  await asha.fill("Search messages", "Line 57");
  await asha.until("found", `[...document.querySelectorAll("[data-pane=main] [data-slot=open-row]")].some((r) => r.innerText.includes("Line 57"))`);
  await asha.click("the first", `document.querySelector("[data-pane=main] [data-slot=open-row] button")`);
  await asha.until("it is marked", `${asha.bubble("Line 57")}?.dataset.marked`);
  same("the address is clean", await asha.run("location.search"), "");
  // The keys go from chat to chat.
  await asha.keys("ArrowDown", 1);
  await asha.until("the other chat", `location.pathname === "/cord/chat/${chat}"`);

  // The page can be loaded again at any place. Of messages, nothing is stored in the browser.
  await b.cdp("Page.reload");
  await asha.sees("While you were away");
  const kept = await asha.run(`(async () => ({ local: Object.keys(localStorage).filter((k) => !k.startsWith("cord-")), session: Object.keys(sessionStorage).filter((k) => k !== "twodb-back"), db: (await indexedDB.databases()).map((d) => d.name), caches: await caches.keys() }))()`);
  same("nothing is kept", kept, { local: [], session: [], db: [], caches: [] });
  same("only small things", await asha.run(`Object.entries(localStorage).every(([, v]) => v.length < 200) && !JSON.stringify(localStorage).includes("away")`), true);
}, LIKE_A_COMPUTER);
