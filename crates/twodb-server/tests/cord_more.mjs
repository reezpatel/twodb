// Groups, mentions, lists, settings, the service worker, and what is not allowed. Started by cord.rs.
import { browser } from "./browser.mjs";
import { LIKE_A_COMPUTER, two } from "./cord_tools.mjs";

await browser(async (b) => {
  const { asha, ben, users, workspace } = await two(b);
  const { js, same, wait, URL_START } = asha;
  const cleo = await asha.second();
  const people = (await cleo("cord.start", {})).people;
  same("Cleo is there", people.some((p) => p.id === cleo.user), true);

  // A group, with a name and members.
  await asha.press("New chat");
  await asha.press("New group");
  await asha.is("no group without a name", `!byName("button", "Create")`);
  await asha.fill("Name", "Garden");
  await asha.press("Ben Okri", "[role=checkbox]");
  await asha.press("Create");
  await asha.until("the group", `/^\\/cord\\/chat\\/[0-9A-Z]{26}$/.test(location.pathname)`);
  const group = await asha.run(`location.pathname.split("/")[3]`);
  await asha.see("You made this group");
  await asha.see("You added Ben Okri");
  await ben.openChat("Garden");
  await ben.see("Asha Rao added you");
  const settled = async (w, mute = 0) => { await wait(mute); await w.until("no menu", `!document.querySelector("[role=menu], [role=dialog]")`); };

  // About the group: its name, who writes, members, and leaving.
  await asha.click("about this chat", `document.querySelector('[data-pane=main] [aria-label^="About this chat"], [data-pane=main] [title="About this chat"]')`);
  await asha.until("beside the chat", `document.querySelector("[data-pane=side]")?.innerText.includes("2 members")`);
  // While the answer takes long, the new name stays in the field.
  const slow = (ms) => asha.run(`(() => { const real = (window.realFetch ??= window.fetch); window.fetch = async (u, o) => { if (${ms} && o?.body?.includes('"cord.chat.save"')) await new Promise((ok) => setTimeout(ok, ${ms})); return real(u, o); }; })()`);
  await slow(700);
  await asha.fill("Name of the group", "Garden plan", { enter: true });
  await asha.never("the old name", `byName("input", "Name of the group").value !== "Garden plan"`, 500);
  await ben.until("the new name", `${ben.row("Garden plan")}`);
  await ben.see("Asha Rao named the group “Garden plan”");
  await asha.fill("Name of the group", " ");
  await asha.see("It cannot be empty.");
  await asha.keys("Escape");
  await asha.fill("Name of the group", " ", { enter: true });
  await asha.untilSame("an empty name is not saved", () => asha.value("Name of the group"), "Garden plan");
  same("the old name", await asha.value("Name of the group"), "Garden plan");
  // Ben is no admin, and adds somebody. He changes nothing else.
  await ben.click("about this chat", `document.querySelector('[data-pane=main] [aria-label^="About this chat"], [data-pane=main] [title="About this chat"]')`);
  await ben.until("beside Ben's chat", `document.querySelector("[data-pane=side]")?.innerText.includes("2 members")`);
  await ben.is("Ben cannot rename", `!byName("input", "Name of the group")`);
  await ben.press("Add");
  await ben.press("Cleo Diaz", "[role=dialog] [role=checkbox]");
  await ben.press("Add", "[role=dialog] button");
  await asha.see("Ben Okri added Cleo Diaz");
  await asha.until("three", `document.querySelector("[data-pane=side]").innerText.includes("3 members")`);
  await asha.press("Only admins write", "[role=switch]");
  await ben.until("Ben cannot write", `!${ben.field} && document.body.innerText.includes("Only the admins write in this group.")`);
  await asha.press("Only admins write", "[role=switch]");
  await ben.until("Ben can write again", ben.field);
  // Two quick presses are on and off, also if the server is slow.
  await asha.press("Only admins write", "[role=switch]");
  await asha.press("Only admins write", "[role=switch]");
  await wait(1800);
  same("as before", (await cleo("cord.chat.get", { id: group })).chat.who_writes, "all");
  await slow(0);
  await asha.press("Options for Ben Okri", "[data-pane=side] button");
  await asha.press("Make an admin", "[role=menuitem]");
  await ben.see("Asha Rao made you an admin");

  // A picture of the group and of a person, which the others see too.
  const picture = await asha.drawn(900, 700);
  const choosing = async (w, button) => {
    await w.cdp("Page.setInterceptFileChooserDialog", { enabled: true });
    // The field for files is made by the button; it gets the file without a window of the system.
    await w.run(`(() => { const click = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function () { if (this.type !== "file") return click.call(this); HTMLInputElement.prototype.click = click; const d = new DataTransfer(); d.items.add(new File([Uint8Array.from(atob(${js(picture)}), (c) => c.charCodeAt(0))], "me.png", { type: "image/png" })); this.files = d.files; this.dispatchEvent(new Event("change", { bubbles: true })); }; })()`);
    await w.press(button);
  };
  const shown = (e) => `(() => { const i = ${e}?.querySelector("img"); return !!i && i.complete && i.naturalWidth > 0; })()`;
  // Her network is slow: the others hear of the picture long before it is there.
  await asha.run(`(() => { const send = XMLHttpRequest.prototype.send; XMLHttpRequest.prototype.send = function (body) { if (!(body instanceof Blob)) return send.call(this, body); XMLHttpRequest.prototype.send = send; setTimeout(() => { window.slowly = true; send.call(this, body); }, 4000); }; })()`);
  await choosing(asha, "Picture");
  await asha.until("the slow upload", "window.slowly");
  await ben.until("the picture in Ben's list", shown(ben.row("Garden plan")));
  await ben.see("Asha Rao changed the picture");

  // Mentions: chosen from a list, with a name to see and an id inside. Ben is named, and it is marked for him.
  await ben.press("Settings");
  await asha.write("Hi @be", { send: false });
  await asha.until("the list of people", `document.querySelector("[role=listbox]")?.innerText.trim() === "Ben Okri"`);
  await asha.keys("Enter");
  same("the name", await asha.run(`${asha.field}.value`), "Hi @Ben Okri ");
  await b.cdp("Input.insertText", { text: "- see **this**" });
  await asha.keys("Enter");
  await ben.until("a mention in the list", `/mentions you/.test(${ben.row("Garden plan")}.innerHTML)`);
  same("saved with the id", (await cleo("cord.message.list", { chat: group, thread: null, count: 1 })).messages[0].message.text, `Hi <@${users.ben}> - see **this**`);
  await ben.openChat("Garden plan");
  await ben.sees("Hi @Ben Okri - see this");
  await ben.write("@all come");
  await asha.sees("@all come");
  same("everybody", (await cleo("cord.message.list", { chat: group, thread: null, count: 1 })).messages[0].message.text, "<@all> come");
  // A person by the name.
  const name = `${asha.bubble("Hi @Ben Okri")}.querySelector("[data-slot=mention]")`;
  await b.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...(await asha.point(name)) });
  await asha.until("the tools", `!!${asha.bubble("Hi @Ben Okri")}.querySelector("[data-slot=message-tools]")`);
  const tools = `${asha.bubble("Hi @Ben Okri")}.querySelector("[data-slot=message-tools]")`;
  await asha.until("the tools leaving the text free", `(() => { const [t, n] = [${tools}, ${name}].map((e) => e.getBoundingClientRect()); return t.bottom <= n.top + 2 || t.top >= n.bottom - 2 || t.left >= n.right || t.right <= n.left; })()`);
  // The keyboard was on one of them and goes elsewhere: they stay as long as the mouse is there.
  await asha.run(`${tools}.querySelector("button").focus()`);
  await asha.run(`${asha.field}.focus()`);
  await wait(100);
  same("the tools stay", await asha.run(`!!${tools}`), true);
  await asha.click("the name in the text", name);
  await asha.until("the page of Ben", `location.pathname === "/cord/person/${users.ben}"`);
  await asha.see("Groups with both of you");
  await asha.press("Message");
  await asha.until("the chat with Ben", `document.querySelector("[data-pane=main] h1")?.textContent === "Ben Okri"`);
  await asha.write("For you alone");
  await ben.until("the new chat", ben.row("Asha Rao"));

  // The list: pin, mute, unread by hand, archive, filters, find.
  const order = (w) => w.run(`[...document.querySelectorAll("[data-slot=chat-row] a")].map((a) => a.getAttribute("aria-label")?.split(",")[0] ?? a.innerText.split("\\n")[0])`);
  const titles = (w) => w.run(`[...document.querySelectorAll("[data-slot=chat-row]")].map((r) => ["Garden plan", "Ben Okri", "Asha Rao", "Notes to myself"].find((n) => r.innerText.includes(n)))`);
  void order;
  await asha.untilSame("the latest first", () => titles(asha), ["Ben Okri", "Garden plan"]);
  await asha.chatMenu("Garden plan", "Pin");
  await asha.untilSame("the pinned one first", () => titles(asha), ["Garden plan", "Ben Okri"]);
  await asha.chatMenu("Garden plan", "Mark as unread");
  await asha.press("Unread");
  await asha.untilSame("only the unread one, and the open one", () => titles(asha), ["Garden plan", "Ben Okri"]);
  await asha.press("Groups");
  await asha.untilSame("only the group", () => titles(asha), ["Garden plan"]);
  await asha.press("All");
  await asha.chatMenu("Garden plan", "Mark as read");
  await asha.until("read", `!${asha.row("Garden plan")}.dataset.unread`);
  await asha.chatMenu("Ben Okri", "Archive");
  await asha.untilSame("archived", () => titles(asha), ["Garden plan"]);
  await asha.press("Archive 1");
  await asha.untilSame("in the archive", () => titles(asha), ["Ben Okri"]);
  // It stays there when somebody writes, as in WhatsApp, until it is taken out.
  await ben.openChat("Asha Rao");
  await ben.write("Are you there?");
  await asha.until("the new message there", `${asha.row("Ben Okri")}.innerText.includes("Are you there?")`);
  await asha.chatMenu("Ben Okri", "Take out of the archive");
  await asha.press("All");
  await asha.untilSame("back from the archive", () => titles(asha), ["Garden plan", "Ben Okri"]);
  await asha.fill("Find a chat", "gar");
  await asha.untilSame("found by a part", () => titles(asha), ["Garden plan"]);
  await asha.keys("Enter");
  await asha.until("the group is open", `location.pathname === "/cord/chat/${group}"`);
  await asha.untilSame("the search is empty", () => asha.value("Find a chat"), "");
  // Muted: no number in the title.
  await asha.press("Options of this chat");
  await asha.press("Mute", "[role=menuitem]");
  await asha.press("8 hours", "[role=menuitem]");
  await asha.has("Muted. Unmute");
  await asha.openChat("Ben Okri");
  await ben.openChat("Garden plan");
  await ben.write("Quiet please");
  await asha.until("in the list", `${asha.row("Garden plan")}.innerText.includes("Quiet please")`);
  await asha.never("a number in the title", `document.title !== "Cord"`);

  // Forwarding, with a file, to a person without a chat yet.
  await asha.paste([["plan.pdf", "application/pdf", Buffer.from("%PDF-1.4 not really").toString("base64")]]);
  await asha.see("plan.pdf");
  await asha.write("The plan");
  await ben.until("the message in the list", `${ben.row("Asha Rao")}.innerText.includes("The plan")`);
  await asha.until("it has arrived", `!${asha.bubble("The plan")}.querySelector("[role=progressbar]")`);
  await asha.menu("The plan", "Forward");
  await asha.press("Cleo Diaz", "[role=dialog] [role=checkbox]");
  await asha.press("Garden plan", "[role=dialog] [role=checkbox]");
  await asha.press("Forward", "[role=dialog] button");
  await asha.see("Forwarded");
  await settled(asha);
  await ben.until("in the group", `${ben.bubble("The plan")}?.innerText.includes("Forwarded") && ${ben.bubble("The plan")}.innerText.includes("plan.pdf")`);
  const chats = (await cleo("cord.start", {})).chats;
  same("Cleo has it", chats.some((c) => c.chat.kind === "direct" && c.last?.message.forwarded && c.last.attachments[0].name === "plan.pdf"), true);
  // Several at once.
  await asha.openChat("Garden plan");
  await asha.menu("Quiet please", "Select");
  await asha.click("another one", `${asha.bubble("@all come")}`);
  await asha.see("2 selected");
  await asha.press("Star them");
  await asha.goTo("Starred");
  await asha.until("two stars", `document.querySelectorAll("[data-pane=main] [data-slot=open-row]").length === 2`);
  await asha.press("Take the star away");
  await asha.until("one star", `document.querySelectorAll("[data-pane=main] [data-slot=open-row]").length === 1`);
  // Files of the chat in one place.
  await asha.openChat("Garden plan");
  await asha.click("about this chat", `document.querySelector('[data-pane=main] [aria-label^="About this chat"], [data-pane=main] [title="About this chat"]')`);
  await asha.press("Files", "[data-pane=side] button");
  await asha.until("the file", `document.querySelector("[data-pane=side]").innerText.includes("plan.pdf")`);
  await asha.press("Close", "[data-pane=side] button").catch(() => asha.keys("Escape"));

  // Notes to myself.
  await asha.press("New chat");
  await asha.press("Notes to myself");
  await asha.until("the notes", `document.querySelector("[data-pane=main] h1")?.textContent === "Notes to myself"`);
  await asha.write("Buy milk");
  await asha.sees("Buy milk");
  await asha.see("Only you");

  // Behind another tab, Ben is not online any more, but still hears what is new.
  await asha.openChat("Ben Okri");
  await asha.see("online");
  const online = `/\\bonline\\b/.test(document.querySelector("[data-pane=main] h1").closest("header").innerText)`;
  await asha.until("Ben is online", online);
  await ben.run(`Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }); document.dispatchEvent(new Event("visibilitychange"));`);
  await asha.until("not online", `!${online}`);
  await asha.write("In the background");
  await ben.until("the title behind the tab", `document.title.startsWith("(")`);
  await ben.run(`delete document.visibilityState; document.dispatchEvent(new Event("visibilitychange"));`);
  await asha.until("online again", online);

  // Receipts: whoever switches them off is not shown as having read, and does not see it of others.
  await ben.press("Settings");
  await ben.press("Others see what I have read", "[role=switch]");
  await ben.press("Others see when I am online and typing", "[role=switch]");
  await asha.openChat("Ben Okri");
  await asha.write("Did you read this?");
  await ben.openChat("Asha Rao");
  await ben.sees("Did you read this?");
  await asha.isRead("Did you read this?", "Arrived");
  await wait(500);
  same("still not read", await asha.ticks("Did you read this?"), "Arrived");
  await asha.until("not online either", `!document.querySelector("[data-pane=main] header, [data-pane=main]").innerText.split("\\n").slice(0, 3).join(" ").includes("online")`);
  await ben.press("Settings");
  await ben.fill("About you", "On holiday until Monday", { enter: true });
  await ben.press("Quiet hours", "[role=switch]");
  await ben.until("the hours", `byName("input", "From")?.value === "22:00"`);
  await ben.fill("From", "23:30");
  await ben.untilSame("they are saved", async () => (await ben.call("cord.start")).preference?.quiet_from, "23:30");
  await asha.goTo("Chats");
  await b.open(`/cord/person/${users.ben}`);
  await asha.see("On holiday until Monday");
  // Notifications: only offered if the server and the browser can do it.
  const manifest = await (await fetch(URL_START + "/cord/manifest.webmanifest")).json();
  same("its icons are there", await Promise.all(manifest.icons.map(async (i) => { const r = await fetch(URL_START + i.src); return r.ok && r.headers.get("content-type") === i.type; })), manifest.icons.map(() => true));

  // The row for notifications is only there if the server sends some. Asking for them goes to the server with the keys of the browser.
  // The service of Google cannot be reached here, so the browser's part is made up.
  const row = `byName("[role=switch]", "Notifications on this device")`;
  // Before the page begins, as it asks at once.
  const pretend = (offered) =>
    b.cdp("Page.addScriptToEvaluateOnNewDocument", { source: `(() => { const real = window.fetch; window.asked = []; let has = null;
      window.fetch = async (u, o) => { const r = o?.body?.includes('"kernel.push.') && JSON.parse(o.body); if (!r) return real(u, o); asked.push([r.method, r.params]); const no = (code) => ({ error: { message: code, data: { code } } });
        return new Response(JSON.stringify(r.method === "kernel.push.key" ? { result: "BPk" } : !${offered} ? no("push.not_possible") : r.params.address === "" ? no("push.address") : { result: null }), { headers: { "content-type": "application/json" } }); };
      Notification.requestPermission = async () => "granted";
      const made = { endpoint: "https://push.example/1", toJSON: () => ({ keys: { p256dh: "P", auth: "A" } }), unsubscribe: async () => ((has = null), true) };
      PushManager.prototype.getSubscription = async () => has;
      PushManager.prototype.subscribe = async (o) => (window.subscribed = o, (has = made)); })()` });
  await b.cdp("Browser.resetPermissions");
  const no = await pretend(false);
  await b.open("/cord/settings");
  await asha.see("Quiet hours");
  await asha.never("the row without push", row);
  await b.cdp("Page.removeScriptToEvaluateOnNewDocument", no);
  const yes = await pretend(true);
  await b.open("/cord/settings");
  await asha.press("Notifications on this device", "[role=switch]");
  await asha.untilSame("told to the server", () => b.run(`JSON.stringify(asked.filter(([m, p]) => m === "kernel.push.add" && p.address))`), JSON.stringify([["kernel.push.add", { plugin: "cord", address: "https://push.example/1", public: "P", secret: "A" }]]));
  same("with the key of the server, and each one is shown", await b.run("subscribed"), { userVisibleOnly: true, applicationServerKey: "BPk" });
  await asha.press("Notifications on this device", "[role=switch]");
  await asha.untilSame("and taken back", () => b.run(`JSON.stringify(asked.at(-1))`), JSON.stringify(["kernel.push.remove", { plugin: "cord", address: "https://push.example/1" }]));
  await b.cdp("Page.removeScriptToEvaluateOnNewDocument", yes);
  await b.open("/cord/");

  // The service worker: it controls only /cord, stores nothing, shows and closes notifications, and a click opens the chat.
  await asha.untilSame("the worker", () => asha.run(`(async () => (await navigator.serviceWorker.getRegistrations()).map((r) => new URL(r.scope).pathname + " " + r.active?.state))()`), ["/cord/ activated"]);
  await b.cdp("Browser.grantPermissions", { permissions: ["notifications"], origin: URL_START });
  await b.cdp("ServiceWorker.enable");
  const registration = await new Promise((ok) => { b.on("ServiceWorker.workerRegistrationUpdated", ({ registrations: [r] }) => r && ok(r.registrationId)); void b.cdp("ServiceWorker.disable").then(() => b.cdp("ServiceWorker.enable")); });
  // Chromium forgets a notification if somebody asks for the list while it is just being shown.
  const push = async (data) => {
    await b.cdp("ServiceWorker.deliverPushMessage", { origin: URL_START, registrationId: registration, data: typeof data === "string" ? data : JSON.stringify(data) });
    await wait(500);
  };
  const notices = () => asha.run(`(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => [n.title, n.body, n.tag]).sort())()`);
  const direct = (await asha.call("cord.chat.direct", { user: users.ben })).chat.id;
  await push({ title: "Ben", body: "One", workspace, chat: direct, number: 900 });
  await asha.untilSame("it is shown", notices, [["Ben", "One", `chat/${direct}`]]);
  await push({ title: "Ben", body: "Two", workspace, chat: direct, number: 901 });
  await asha.untilSame("a newer one takes its place", notices, [["Ben", "Two", `chat/${direct}`]]);
  await push({ title: "Garden", body: "Three", workspace, chat: group, thread: "01MAJTHREAD000000000000000", number: 7 });
  await push({ title: "Ben", body: "Incoming call", workspace, chat: direct, call: "01MAJCALL00000000000000000", ringing: true });
  await asha.untilSame("three", async () => (await notices()).length, 3);
  await push({ done: true, chat: direct, number: 900 });
  await wait(200);
  same("a newer one stays", (await notices()).length, 3);
  await push({ done: true, chat: direct, call: "01MAJCALL00000000000000000" });
  await asha.untilSame("it rings no more", async () => (await notices()).map((n) => n[1]), ["Three", "Two"].sort((x, y) => (x === "Two" ? -1 : 1)));
  await push({ done: true, chat: direct, number: 901 });
  await asha.untilSame("the read one goes", async () => (await notices()).map((n) => n[1]), ["Three"]);
  await push({ done: true, chat: group, thread: "01MAJTHREAD000000000000000", number: 7 });
  await asha.untilSame("none", notices, []);
  // What cannot be understood is still shown, or the browser takes the permission away.
  await push("not JSON");
  await asha.untilSame("something", async () => (await notices()).map((n) => [n[0], n[1]]), [["Cord", "There is something new"]]);
  await asha.run(`(async () => (await (await navigator.serviceWorker.ready).getNotifications()).forEach((n) => n.close()))()`);
  // Reading here takes the notification away.
  const last = (await asha.call("cord.chat.get", { id: group })).last.message.number;
  await ben.openChat("Garden plan");
  await ben.write("News for the worker");
  await asha.until("it came", `${asha.row("Garden plan")}.innerText.includes("News for the worker")`);
  await push({ title: "Garden", body: "News", workspace, chat: group, number: last + 1 });
  await asha.untilSame("shown", async () => (await notices()).length, 1);
  await asha.openChat("Garden plan");
  await asha.untilSame("read, so it goes", notices, []);
  // A click opens the chat in the window that is there, without loading it anew.
  await asha.goTo("Starred");
  await asha.run("window.same = true");
  await asha.run(`navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { open: "/chat/${direct}", workspace: ${js(workspace)} } }))`);
  await asha.until("the chat", `location.pathname === "/cord/chat/${direct}" && window.same`);
  await asha.run(`navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { open: "https://example.org" } }))`);
  await asha.never("another website", `location.pathname !== "/cord/chat/${direct}"`, 200);
  same("nothing is stored", await asha.run(`caches.keys()`), []);

  // The hub has a program that removes the old worker of the whole address. That of Cord stays.
  await asha.run(`navigator.serviceWorker.register("/sw.js", { scope: "/" }).then(() => 0, () => 0)`);
  await asha.untilSame("only that of Cord", () => asha.run(`(async () => (await navigator.serviceWorker.getRegistrations()).map((r) => new URL(r.scope).pathname))()`), ["/cord/"]);

  // Files: an address of the storage cannot be used without a link, and a stranger gets nothing.
  await b.open(`/cord/chat/${group}`);
  // Ben leaves. The chat goes away for him, at once, and the others see it.
  await ben.click("about this chat", `document.querySelector('[data-pane=main] [aria-label^="About this chat"], [data-pane=main] [title="About this chat"]')`);
  await ben.press("Leave the group");
  await ben.press("Leave", "[role=dialog] button");
  await ben.until("the group is gone", `!${ben.row("Garden plan")} && ["/cord", "/cord/"].includes(location.pathname)`);
  await asha.see("Ben Okri left");
  await ben.open(`/cord/chat/${group}`);
  await ben.see("This chat is not there");
  // Deleting it for everybody, from the page about it.
  await b.open(`/cord/chat/${group}/info`);
  await asha.press("Delete the group for everybody");
  await asha.press("Delete for everybody", "[role=dialog] button");
  await asha.until("it is gone", `!${asha.row("Garden plan")}`);

  // The session ends elsewhere: what was written stays on the page, and it asks before it goes to the sign-in page.
  await asha.openChat("Ben Okri");
  await asha.write("Not sent yet, only written", { send: false });
  same("the page asks before it goes", await asha.run(`(() => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()`), true);
  same("signed out", await b.run(`fetch("/api/auth/leave", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then((r) => r.status)`), 200);
  // What others write does not come any more, and the page asks.
  await ben.openChat("Asha Rao");
  await ben.write("Written after signing out");
  await asha.see("You are signed out");
  await asha.never("a message after signing out", `document.body.innerText.includes("Written after signing out")`, 1500);
  await asha.keys("Escape");
  await asha.until("the dialog closing", `!document.querySelector("[role=dialog]")`);
  same("the text is still there", await asha.run(`${asha.field}.value`), "Not sent yet, only written");
  await asha.run(`${asha.field}.focus()`);
  await asha.keys("Enter");
  await asha.see("You are signed out");
  await asha.keys("Escape");
  await asha.has("Try again");
  same("not sent", (await ben.texts()).includes("Not sent yet, only written"), false);
  same("still on this page", await asha.run(`location.pathname.startsWith("/cord/chat/")`), true);
}, LIKE_A_COMPUTER);
