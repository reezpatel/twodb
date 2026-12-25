// Every screen of Cord, wide and on a phone, light and dark: nothing cut off, covered or without a name, and the rules of axe. Also
// what is different on a phone. Started by cord.rs.
import { browser } from "./browser.mjs";
import { LIKE_A_COMPUTER, two } from "./cord_tools.mjs";

await browser(async (b) => {
  const { asha, ben, users } = await two(b);
  const { js, run, until, see, open, press, keys, wait, same, look, call, size, dark, cdp, sees, menu, tool, openChat } = asha;
  await look("empty");

  // Something of everything, with long names and strange texts.
  const cleo = await asha.second();
  const long = "A very long name of a group that certainly does not fit into one line, Donaudampfschifffahrtsgesellschaft";
  const id = () => { const all = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; let t = Date.now(), x = ""; for (let i = 0; i < 10; i++, t = Math.floor(t / 32)) x = all[t % 32] + x; for (let i = 0; i < 16; i++) x += all[Math.floor(Math.random() * 32)]; return x; };
  const group = id();
  await call("cord.chat.group", { id: group, title: long.slice(0, 100), members: [users.ben, cleo.user] });
  const send = async (as, by, text, more = {}) => {
    const m = { id: id(), chat_id: group, sender_id: by, kind: "text", text, thread_id: null, also_in_chat: false, quote_id: null, forwarded: false, via: null, call_id: null, notice: null, sent_at: Date.now(), edited_at: null, deleted_at: null, number: null, ...more };
    await as("cord.message.send", { attachments: [], message: m });
    return m.id;
  };
  const [A, B, C] = [(t, m) => send(call, users.asha, t, m), (t, m) => send(ben.call, users.ben, t, m), (t, m) => send(cleo, cleo.user, t, m)];
  const direct = (await call("cord.chat.direct", { user: users.ben })).chat.id;
  await cleo("cord.person.save", { about: "In the garden, or on the way to it, with a very long line about it that has no end", picture: null });
  const first = await B(`Hi <@${users.asha}>, **see** the _plan_ at https://example.org/a/very/long/address/that/goes/on/and/on/and/on.html?with=more ~~or not~~`);
  await A("- one\n- two\n- three\n\n```\nlong code that goes on and on and on and on and on and on and on and on and on and on and on\n```\n> a quote\n\nand `code`");
  const asked = await C(`Can everybody come? ${"Really everybody. ".repeat(20)}`, { quote_id: first });
  await A("averylongwordwithoutanyspaces".repeat(8), { quote_id: asked });
  await B("🎉🎉");
  for (const [as, e] of [[call, "👍"], [ben.call, "👍"], [cleo, "👍"], [ben.call, "❤️"], [cleo, "🎉"], [cleo, "😂"], [ben.call, "😮"]]) await as("cord.message.react", { message: asked, emoji: e, on: true });
  await B("Yes, of course", { thread_id: asked });
  await A("I bring the rake", { thread_id: asked });
  await C("Me too", { thread_id: asked, also_in_chat: true });
  await call("cord.message.pin", { message: first, on: true }).catch(() => call("cord.message.pin", { chat: group, message: first, on: true }));
  await call("cord.message.star", { message: asked, on: true });
  const wrong = await B("Oops");
  await ben.call("cord.message.delete", { id: wrong }).catch(() => ben.call("cord.message.delete", { message: wrong }));
  await call("cord.message.forward", { key: id(), messages: [first], to: [direct] });
  await send(ben.call, users.ben, "Short", { chat_id: direct });
  // A call that nobody took.
  if (process.env.CALLS) {
    const c = await call("cord.call.start", { chat: direct, video: true, device: "looks" });
    await call("cord.call.end", { id: c.call.id, why: "ended" });
  }
  const [wide, tall] = [await asha.drawn(1600, 900), await asha.drawn(500, 1200, "#a30")];
  await open("/cord/chat/" + group);
  await asha.see("Me too");
  await asha.paste([["wide.png", "image/png", wide]]);
  await until("the picture above the field", `document.querySelectorAll("[data-pane=main] [data-slot=file-card]").length === 1`);
  await look("wide-writing");
  await asha.write("One picture");
  await sees("One picture");
  await asha.paste([["wide.png", "image/png", wide], ["tall.png", "image/png", tall], ["a.png", "image/png", tall], ["b.png", "image/png", wide], ["c.png", "image/png", wide], ["a file with a really long name that does not fit anywhere.pdf", "application/pdf", "JVBERi0="]]);
  await until("the files", `document.querySelectorAll("[data-pane=main] [data-slot=file-card]").length === 6`);
  await asha.write("Many");
  await until("all sent", `${asha.bubble("Many")} && !document.querySelector("[role=progressbar]") && !window.name`);
  await until("the pictures", `[...document.querySelectorAll("[data-slot=media-tile] img")].every((i) => i.complete)`);
  await wait(300);

  const text = (words) => () => see(words);
  const chat = () => until("the messages", `!!${asha.bubble("Many")}`);
  const top = async () => { await chat(); await run(`document.querySelector("[data-pane=main] [role=log]").scrollTop = 0`); await sees("Hi @Asha Rao"); };
  const thread = () => until("the thread", `!!${asha.bubble("Yes, of course", "side")}`);
  const pages = [
    ["chats", "/", text("Donaudampf")], ["chat", `/chat/${group}`, chat], ["chat-top", `/chat/${group}`, top], ["direct", `/chat/${direct}`, text("Short")], ["thread", `/chat/${group}/thread/${asked}`, thread],
    ["info", `/chat/${group}/info`, () => until("the members", `document.querySelector("[data-pane=side]")?.innerText.includes("3 members") && document.querySelectorAll("[data-pane=side] [data-slot=media-tile]").length > 3`)],
    ["info-direct", `/chat/${direct}/info`, text("Clear for me")], ["person", `/person/${cleo.user}`, text("Groups with both of you")], ["gone", `/chat/${id()}`, text("This chat is not there")], ["nobody", `/person/${id()}`, text("Nobody has this address")],
    ["threads", "/threads", () => until("a thread", `document.querySelectorAll("[data-pane=main] [data-slot=open-row]").length === 1`)], ["starred", "/starred", () => until("a star", `document.querySelectorAll("[data-pane=main] [data-slot=open-row]").length === 1`)],
    ["calls", "/calls", () => until("a call", `!!document.querySelector("[data-pane=main] [data-slot=open-row], [data-pane=main] [data-slot=empty-state]")`)], ["search-empty", "/search", text("Search all messages")], ["search", "/search?text=everybody", () => until("found", `!!document.querySelector("[data-pane=main] [data-slot=open-row]")`)],
    ["search-nothing", "/search?text=zzzz", text("Nothing found")], ["settings", "/settings", text("Quiet hours")],
  ];
  const all = async (how) => {
    for (const [name, path, ready] of pages) {
      await open("/cord" + path);
      await ready();
      await look(`${how}-${name}`);
    }
  };
  const shut = async () => {
    for (let i = 0; i < 4 && (await run(`!!document.querySelector("[role=dialog], [role=menu]")`)); i++) await keys("Escape"), await wait(200);
    await until("it closing", `!document.querySelector("[role=dialog], [role=menu]")`);
  };
  const show = async (name, how) => (await wait(250), await look(`${how}-${name}`), await shut());
  /** Dialogs and menus that work the same everywhere. */
  const opened = async (how) => {
    await open("/cord/");
    await see("Donaudampf");
    await press("New chat");
    await see("With the members of");
    await show("new-chat", how);
    await press("New chat");
    await press("New group");
    await asha.press("Cleo Diaz", "[role=checkbox]");
    await show("new-group", how);
    await open(`/cord/chat/${group}/info`);
    await see("Leave the group");
    await press("Options for Cleo Diaz");
    await show("member", how);
    await press("Leave the group");
    await show("leave", how);
    await press("Clear for me");
    await show("clear", how);
    await press("Files");
    await see("a file with a really");
    await look(`${how}-files`);
    await open(`/cord/chat/${group}`);
    await chat();
    await press("Options of this chat");
    await show("chat-menu", how);
    await asha.click("a picture", `${asha.bubble("Many")}.querySelector("[data-slot=media-tile] button")`);
    await until("the viewer", `!!document.querySelector("[data-slot=media-viewer] img")`);
    await show("viewer", how);
    await press("Emoji");
    await until("the emoji", `document.querySelectorAll("[data-emoji]").length > 100`);
    await show("emoji", how);
  };
  await all("wide");
  await opened("wide");
  await tool("One picture", "React");
  await show("react", "wide");
  await menu("One picture");
  await show("menu", "wide");
  await menu("One picture", "Details");
  await see("Who has it");
  await show("details", "wide");
  await menu("One picture", "Forward");
  await show("forward", "wide");
  await menu("One picture", "Edit");
  await see("Changing your message");
  await look("wide-editing");
  await keys("Escape");
  await tool("One picture", "Quote");
  await asha.write("@", { send: false });
  await until("the people", `!!document.querySelector("[role=listbox]")`);
  await look("wide-mention");
  await keys(["Escape", "Backspace", "Escape"]);
  await until("nothing above the field", `!document.querySelector("[data-slot=message-input] [data-slot=quote-box], [role=listbox]")`);
  await menu("One picture", "Select");
  await see("1 selected");
  await look("wide-selected");
  await press("Record a voice message").catch(() => {});
  await dark(true);
  await all("dark");
  await opened("dark");

  // A tablet and a phone.
  await dark(false);
  await size(900, 700);
  await all("middle");
  await size(390, 800);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await all("phone");
  await opened("phone");
  await dark(true);
  await all("phone-dark");
  await dark(false);
  await size(320, 600);
  await all("small");
  await size(390, 800);

  // On a phone, one thing after the other: list, chat, thread, and back.
  await open("/cord/");
  await see("Donaudampf");
  same("only the list", await run(`[...document.querySelectorAll("[data-pane]")].filter((p) => p.checkVisibility()).map((p) => p.dataset.pane)`), ["list"]);
  const tap = async (what, e, long = 0) => {
    await asha.until(what, `pointOf(${e})`);
    await wait(150);
    const at = await run(`(() => { return pointOf(${e}); })()`);
    await cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
    await wait(long || 30);
    await cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  await tap("the chat", `${asha.row("Donaudampf")}.querySelector("a")`);
  await until("the chat alone", `(() => { const p = [...document.querySelectorAll("[data-pane]")].filter((p) => p.checkVisibility()); return p.length === 1 && p[0].dataset.pane === "main"; })()`);
  same("the field does not take the keyboard by itself", await run(`document.activeElement?.tagName`) !== "TEXTAREA", true);
  // A long press opens the menu, and a reaction is one more touch away.
  await tap("a long press", `${asha.bubble("Many")}.querySelector("[data-slot=markdown]")`, 700);
  await until("the menu", `!!document.querySelector("[role=menu]")`);
  await look("phone-menu");
  await tap("a heart", `byName("[role=menuitem]", "React with ❤️")`);
  await until("the heart", `!!${asha.bubble("Many")}.querySelector("[data-slot=reaction-chip]")`);
  // Swiping to the right quotes.
  const at = await asha.point(`${asha.bubble("Many")}.querySelector("[data-slot=markdown]")`);
  await cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  for (let i = 1; i <= 8; i++) await cdp("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: at.x + i * 11, y: at.y }] }), await wait(16);
  await cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await until("the quote above the field", `document.querySelector("[data-slot=message-input] [data-slot=quote-box]")?.innerText.includes("Many")`);
  await tap("the thread", `${asha.bubble("Can everybody come")}?.querySelector("[data-slot=thread-link]")`);
  await thread();
  await tap("back", `byName("[data-pane=side] button", "Back")`);
  await until("the chat again", `document.querySelector("[data-pane=main]").checkVisibility()`);
  await tap("back", `byName("[data-pane=main] button", "Back")`);
  await until("the list again", `document.querySelector("[data-pane=list]").checkVisibility()`);
  same("a press below goes to the threads", (await tap("threads", `[...document.querySelectorAll("[data-slot=bottom-bar] button")][1]`), await until("the threads", `location.pathname === "/cord/threads"`), true), true);
  void js;
}, { width: 1440, strict: true, ...LIKE_A_COMPUTER });
