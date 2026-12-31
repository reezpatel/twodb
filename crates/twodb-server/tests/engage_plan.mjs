// Calendars and contacts of a made-up Google both ways, reminders, and SMS of a made-up phone, with the real plugin. Started by
// engage_plan.rs.
import { browser } from "./browser.mjs";
import { tools } from "./engage_tools.mjs";

const { GOOGLE, URL_START } = process.env;
await browser(async (b) => {
  const t = tools(b);
  const { cdp, find, run, until, see, gone, press, type, open, at, picture, control, choose, js, wait, same, keys, row, listed, pick, field } = t;
  // The server knows no time zone of the user before it is chosen.
  await cdp("Emulation.setTimezoneOverride", { timezoneId: "Asia/Kolkata" });
  const day = (n = 0) => new Date(Date.now() + 5.5 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
  const event = (title) => `[...document.querySelectorAll("main button")].filter((b) => (b.getAttribute("aria-label") ?? b.textContent).includes(${js(title)}))`;
  const dialogGone = () => until("the dialog closing", `!document.querySelector("[role=dialog]")`);
  const inDialog = (text) => until(`"${text}" in the dialog`, `[...document.querySelectorAll("[role=dialog]")].some((d) => d.innerText.includes(${js(text)}))`);
  const call = (method, params) => run(`(async () => {
    const account = (await (await fetch("/api/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "kernel.account", params: {} }) })).json()).result;
    const workspace = account.workspaces[0].id;
    const ask = async (method, params, scope) => { const r = await (await fetch("/api/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params, scope }) })).json(); if (r.error) throw new Error(JSON.stringify(r.error)); return r.result; };
    const spaces = (await ask("kernel.spaces", {}, { workspace })).map((s) => s.id);
    if (!${js(method)}) return { workspace, space: spaces[0], user: account.user.id };
    return ask(${js(method)}, ${js(params ?? {})}, { workspace, spaces });
  })()`);
  /** Until the made-up Google has it. */
  const there = async (what, name, test) => {
    for (let i = 0; i < 150; i++) {
      const found = JSON.parse(await control(name)).filter(test);
      if (found.length) return found;
      await wait(100);
    }
    throw new Error(`${what} did not come to Google: ${await control(name)}`);
  };
  /** The server looks every two minutes by itself; this asks it to do it now. */
  const look = async () => {
    // It does not ask again within 10 seconds.
    await wait(10_500);
    await press("Look for new mail");
  };
  await t.signUp();

  // The hub leads to all that works, and SMS is nowhere without a phone.
  await see("Contacts");
  await press("Home", '[aria-label="Apps"] a');
  await press("Engage");
  await at("/engage/mail/inbox");
  await until("the menu", `${find} !!named("aside button", "Contacts")`);
  same("no SMS yet", await run(`${find} !!named("aside button", "Messages")`), false);
  await open("/engage/sms");
  await at("/engage/mail/inbox");

  // Google, where the user leaves out the box for calendars: mail works, and there is a way to allow more.
  const allow = async () => {
    await until("the page of Google", `location.origin === ${js(GOOGLE)} && !!document.querySelector("#ok")`);
    await run(`document.querySelector("#ok").click()`);
    await at("/engage/settings/accounts");
    await see("root@gmail.example");
  };
  await open("/engage/settings/accounts");
  await press("Add");
  await press("Gmail");
  await allow();
  same("only mail", (await call("engage.start")).accounts.map((a) => [a.calendars, a.contacts, a.calendars_problem]), [[false, false, null]]);
  const more = "Also use calendars and contacts of root@gmail.example";
  await until("the way to more", `${find} !!named("button", ${js(more)})`);
  await picture("plan-allow-more");
  await press("Edit root@gmail.example");
  await press("Calendars", "[role=switch]");
  await press("Save");
  await inDialog("You have not allowed this at Google yet");
  await picture("plan-not-allowed");
  await control("allow-all");
  await press("Allow at Google");
  await allow();
  await press("Also use contacts of root@gmail.example");
  await allow();
  await until("all being used", `${find} !document.querySelector('[aria-label^="Also use"]')`);

  // What is at Google is here, at the right time.
  await call("engage.preference.save", { preference: { id: "00000000000000000000000000", owner_id: (await call("")).user, default_account: null, default_calendar: null, undo_seconds: 0, time_zone: "Asia/Kolkata", week_starts: "monday", swipe_left: "", swipe_right: "" } });
  await open(`/engage/calendar/day/${day()}`);
  await until("the event of Google", `${event("Stand-up")}.length === 1`);
  same("at 9", await run(`${event("Stand-up")}[0].getAttribute("aria-label").startsWith("9:00")`), true);
  await see("Work at Google");
  await picture("plan-calendar");
  await control("from-google");
  await look();
  await until("the change made there", `${event("Morning round")}.length === 1`);

  // One day of the series, changed here, is changed there, and only there.
  await run(`${event("Morning round")}[0].click()`);
  await press("Edit");
  await inDialog("This event repeats");
  await type("Title", "Late round");
  await press("Save");
  await see("The event was changed.");
  await dialogGone();
  const [one] = await there("the changed day", "events", (e) => e.summary === "Late round");
  same("a day of the series", [one.recurringEventId, one.start.timeZone], ["abcde1", "Asia/Kolkata"]);
  await keys("n");
  await at(`/engage/calendar/day/${day(1)}`);
  await until("the next day", `${event("Morning round")}.length === 1 && ${event("Late round")}.length === 0`);

  // This and all later ones away.
  await run(`${event("Morning round")}[0].click()`);
  await press("Delete");
  await inDialog("Only this one");
  await choose("Only this one", "This one and all later ones");
  await press("Delete");
  await see("The event was deleted.");
  await until("it being gone", `${event("Morning round")}.length === 0`);
  await there("the end of the series", "events", (e) => e.id === "abcde1" && /UNTIL|COUNT=1/.test(e.recurrence[0]));

  // A new one here, in a calendar of Google.
  await press("Event");
  await inDialog("New event");
  await type("Title", "Harbour walk");
  await press("Create");
  await see("The event was created.");
  await dialogGone();
  await there("the new event", "events", (e) => e.summary === "Harbour walk");
  same("once", JSON.parse(await control("events")).filter((e) => e.summary === "Harbour walk").length, 1);

  // A calendar of its own, and one by link.
  await press("Add a calendar");
  await type("Name", "Garden");
  await press("Add");
  await see("The calendar was added.");
  await dialogGone();
  await press("Add a calendar");
  await press("By link");
  await type("Link", `${GOOGLE}/user`);
  await press("Add");
  await until("why not", `!!document.querySelector("[role=dialog] [role=alert], [role=dialog] [data-slot=alert]")`);
  await type("Link", `${GOOGLE}/team.ics`);
  await press("Add");
  await dialogGone();
  await see("Team days");
  await open(`/engage/calendar/month/${day()}`);
  await until("the event of the link", `${event("Open house")}.length === 1`);
  await run(`${event("Open house")}[0].click()`);
  await inDialog("This calendar can only be read.");
  await keys("Escape");
  await dialogGone();
  await picture("plan-month");

  // A reminder on the open page: an event that begins in a moment.
  const garden = (await call("engage.start")).calendars.find((c) => c.name === "Garden");
  const soon = Date.now() + 61_000;
  const me = (await call("")).user;
  await call("engage.event.save", {
    event: {
      id: "01MAPZZZZZZZZZZZZZZZZZZZZZ", calendar_id: garden.id, uid: "", title: "Water the beans", description: "", location: "", link: null, all_day: false, starts_at: soon, ends_at: soon + 3_600_000, time_zone: "Asia/Kolkata",
      repeats: null, skipped: [], over_at: 0, series_id: null, instead_of: null, state: "confirmed", busy: true, organizer: null, guests: [], reminders: [1], edited_at: 0,
    },
    which: "All", tell_guests: false,
  });
  for (let i = 0; i < 100 && !(await run(`document.body.innerText.includes("Water the beans: ")`)); i++) await wait(300);
  await see("Water the beans: ");
  await picture("plan-reminder");
  await press("Open");
  await at(`/engage/calendar/day/${day()}`);
  await until("the event", `${event("Water the beans")}.length === 1`);
  // Only once.
  await run(`[...document.querySelectorAll("[data-slot=toaster] button")].forEach((x) => x.click())`);
  await wait(21_000);
  same("not again", await run(`document.body.innerText.includes("Water the beans: ")`), false);

  // Reminders while Engage is closed. The service of the browser cannot be reached here, so its part is made up.
  const yes = await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `(() => { const real = window.fetch; window.asked = []; let has = null;
    window.fetch = async (u, o) => { const r = o?.body?.includes('"kernel.push.') && JSON.parse(o.body); if (!r || r.params.address === "") return real(u, o); asked.push([r.method, r.params]); return new Response(JSON.stringify({ result: r.method === "kernel.push.key" ? "BPk" : null }), { headers: { "content-type": "application/json" } }); };
    Notification.requestPermission = async () => "granted";
    Object.defineProperty(Notification, "permission", { get: () => "granted" });
    const made = { endpoint: "https://push.example/1", toJSON: () => ({ keys: { p256dh: "P", auth: "A" } }), unsubscribe: async () => ((has = null), true) };
    PushManager.prototype.getSubscription = async () => has;
    PushManager.prototype.subscribe = async () => (has = made); })()` });
  await open("/engage/settings/notifications");
  // Whether the server sends any for Engage was asked for real.
  await press("Reminders on this device", "[role=switch]");
  await until("the address", `asked.some(([m, p]) => m === "kernel.push.add" && p.address === "https://push.example/1" && p.plugin === "engage")`);
  await picture("plan-notifications");
  await press("Reminders on this device", "[role=switch]");
  await until("it being taken back", `asked.at(-1)[0] === "kernel.push.remove"`);
  await cdp("Page.removeScriptToEvaluateOnNewDocument", yes);
  await open("/engage/calendar");
  await until("the worker", `(async () => (await navigator.serviceWorker.getRegistrations()).some((r) => new URL(r.scope).pathname === "/engage/" && r.active?.state === "activated"))()`);
  await cdp("Browser.grantPermissions", { permissions: ["notifications"], origin: URL_START });
  const known = new Promise((ok) => b.on("ServiceWorker.workerRegistrationUpdated", ({ registrations: [r] }) => r && ok(r.registrationId)));
  await cdp("ServiceWorker.enable");
  const registration = await known;
  const push = async (data) => {
    await cdp("ServiceWorker.deliverPushMessage", { origin: URL_START, registrationId: registration, data });
    await wait(500);
  };
  const notices = () => run(`(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => [n.title, n.body]).sort())()`);
  await push(JSON.stringify({ title: "Dentist", body: "Mon 5 Jan 2026, 09:00", workspace: "w", event: "e1", day: "2026-01-05" }));
  same("it is shown", await notices(), [["Dentist", "Mon 5 Jan 2026, 09:00"]]);
  await push(JSON.stringify({ title: "Dentist", body: "Now", workspace: "w", event: "e1", day: "2026-01-05" }));
  same("a later one takes its place", await notices(), [["Dentist", "Now"]]);
  await push("not JSON");
  same("something is always shown", (await notices())[1], ["Engage", "An event begins soon"]);

  // Contacts, both ways.
  await press("Contacts", "aside button");
  await listed("Bruno Silva");
  await pick("Bruno Silva");
  await until("him", `[...document.querySelectorAll("h2")].some((h) => h.textContent === "Bruno Silva")`);
  await press("Edit");
  await type("Job", "Gardener");
  await press("Save");
  await see("Saved.");
  await dialogGone();
  await there("the job", "people", (p) => p.organizations?.[0]?.title === "Gardener" && p.names[0].familyName === "Silva");
  await picture("plan-contact");
  await press("New contact");
  await type("First name", "Zed");
  await press("Create");
  await until("the new one", `[...document.querySelectorAll("h2")].some((h) => h.textContent === "Zed")`);

  // A phone: its messages appear by themselves, and it sends what is written here.
  const { cookies } = await cdp("Network.getCookies", { urls: [URL_START] });
  await fetch(process.env.CONTROL + "phone", { method: "POST", body: JSON.stringify({ ...(await call("")), cookie: cookies.find((c) => c.name.includes("twodb-hub")).value }) });
  for (let i = 0; i < 100 && !(await run(`${find} [...document.querySelectorAll("aside button")].some((x) => x.textContent.startsWith("Messages"))`)); i++) await wait(200);
  await run(`[...document.querySelectorAll("aside button")].find((x) => x.textContent.startsWith("Messages")).click()`);
  await at("/engage/sms");
  const chatRow = (text) => `[...document.querySelectorAll("[data-slot=chat-row]")].find((r) => r.textContent.includes(${js(text)}))`;
  await until("the incoming message", `!!${chatRow("Are you coming?")}`);
  await until("the name of the contact", `!!${chatRow("Bruno Silva")}`);
  await run(`${chatRow("Are you coming?")}.querySelector("a").click()`);
  await until("the field", `!!document.querySelector("textarea[aria-label='Message SMS']")`);
  await run(`document.querySelector("textarea[aria-label='Message SMS']").focus()`);
  await cdp("Input.insertText", { text: "Yes, at 5" });
  await keys("Enter");
  await see("Waits for the phone");
  await picture("plan-sms");
  await control("phone-sends");
  await press("Look for new mail");
  await see("Delivered");
  await until("the code in the inbox", `!!${chatRow("482913")}`);
  await until("the code in its conversation", `!!${chatRow("482913")}`);
  await run(`${chatRow("482913")}.querySelector("a").click()`);
  await until("the button", `${find} !!named("button", "Copy 482913")`);
  await until("the other conversation not shown here", `!${chatRow("Are you coming?")}`);
  await open("/engage/search?q=coming");
  await press("Messages", "aside button");
  await until("the found conversation", `!!${chatRow("Bruno Silva")} && ${chatRow("Bruno Silva")}.textContent.includes("Yes, at 5")`);
});
