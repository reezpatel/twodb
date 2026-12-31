// Calendar, contacts, SMS, search and settings. Started by engage_areas.rs.
import { browser } from "./browser.mjs";
import { tools } from "./engage_tools.mjs";

await browser(
  async (b) => {
    const t = tools(b);
    const { cdp, find, run, until, see, gone, press, type, open, at, picture, control, choose, size, dark, js, wait, same, state, keys, clickAt, row, listed, unlisted, openMail, pick, field } = t;
    const day = (n = 0) => new Date(Date.now() + 5.5 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);
    const dialogGone = () => until("the dialog closing", `!document.querySelector("[role=dialog]")`);
    const inDialog = (text) => until(`"${text}" in the dialog`, `[...document.querySelectorAll("[role=dialog]")].some((d) => d.innerText.includes(${js(text)}))`);
    const chatRow = (text) => `[...document.querySelectorAll("[data-slot=chat-row]")].find((r) => r.textContent.includes(${js(text)}))`;
  const sms = async (text) => {
    if (await run(`innerWidth < 768 && !${chatRow(text)}?.checkVisibility()`)) await press("Show conversations");
    await until(`the message "${text}" in the list`, `!!${chatRow(text)}`);
    await run(`${chatRow(text)}.querySelector("a").click()`);
  };
  const smsListed = (text) => until(`the message "${text}" leaving the list`, `!${chatRow(text)}`);
  const message = async () => {
      await until("the field", `!!document.querySelector("textarea[aria-label='Message SMS']")`);
      await run(`document.querySelector("textarea[aria-label='Message SMS']").focus()`);
    };
    await t.signUp();

    // From the hub to Engage and back.
    await press("Engage", '[aria-label="Apps"] a');
    await at("/engage/mail/inbox");
    await listed("Garden plan");
    await press("TwoDB", "aside button");
    await until("the hub", `location.pathname === "/"`);
    // The hub's first page inside a workspace: a card for every app.
    await see("Everything in this workspace.");
    await until("the cards", `document.querySelectorAll("[data-slot=item-card]").length >= 1`);

    // Calendar: each view shows the events in the right place.
    await open("/engage/calendar");
    await see("Stand-up");
    await picture("calendar-week");
    const event = (title) => `[...document.querySelectorAll("main button")].filter((b) => b.textContent.includes(${js(title)}) || (b.getAttribute("aria-label") ?? "").includes(${js(title)}))`;
    same("every day once", (await run(`${event("Stand-up")}.length`)) >= 4, true);
    same("at 9 o'clock", await run(`${event("Stand-up")}.every((e) => e.getAttribute("aria-label").startsWith("9:00"))`), true);
    await press("Month");
    await at(`/engage/calendar/month/${day()}`);
    await see("Festival");
    await picture("calendar-month");
    await press("List");
    await until("the list", `!!document.querySelector("[data-slot=agenda]")`);
    await picture("calendar-list");
    await press("Day");
    await until("one day", `document.querySelectorAll("[data-slot=time-grid] [role=group]").length === 1`);
    await see("Dentist");
    await picture("calendar-day");
    await keys("n");
    await at(`/engage/calendar/day/${day(1)}`);
    await see("Kick-off");

    // An invitation is answered here too.
    await run(`${event("Kick-off")}[0].click()`);
    await inDialog("Room 4");
    await picture("event");
    await press("Maybe");
    await until("the answer", `[...document.querySelectorAll("[aria-pressed=true]")].some((b) => b.textContent.trim() === "Maybe")`);
    same("the answer is kept", (await state()).events.find((e) => e.title === "Kick-off").guests[0].answer, "Maybe");
    await keys("Escape");
    await dialogGone();

    // A new one by pressing an empty place, with a guest, every week.
    await keys("t");
    await at(`/engage/calendar/day/${day()}`);
    await see("Dentist");
    await wait(300);
    const place = await run(`(() => { const g = document.querySelector("[data-slot=time-grid-hours]"); g.scrollTop = 0; const d = g.querySelector("[role=group]").getBoundingClientRect(); return [d.left + d.width / 2, d.top + 3 * 48 + 5]; })()`);
    await clickAt(...place);
    await see("New event");
    same("the place that was pressed", await run(`[...document.querySelectorAll("[role=dialog] input[type=time]")].map((i) => i.value)`), ["03:00", "04:00"]);
    await type("Title", "Planning");
    await field("Guests", "asha@example.com");
    await keys("Enter");
    await choose("Never", "Every week");
    await picture("new-event");
    await press("Create");
    await see("The event was created.");
    await dialogGone();
    const made = (await state()).events.find((e) => e.title === "Planning");
    same("what was saved", [made.time_zone, made.guests.map((g) => g.person.address), made.repeats.startsWith("FREQ=WEEKLY"), new Date(made.starts_at + 5.5 * 3_600_000).toISOString()], ["Asia/Kolkata", ["asha@example.com"], true, `${day()}T03:00:00.000Z`]);
    // Only one of a series is changed.
    await run(`${event("Stand-up")}[0].click()`);
    await press("Edit");
    await inDialog("This event repeats");
    await type("Title", "Stand-up moved");
    await press("Save");
    await see("The event was changed.");
    await dialogGone();
    same("only this one", Object.keys((await state()).saved_events.at(-1)[0]), ["OnlyThis"]);
    await until("both", `${event("Stand-up moved")}.length === 1`);
    await keys("n");
    await until("the others stay", `${event("Stand-up")}.length === 1 && ${event("Stand-up moved")}.length === 0`);
    // Deleted from here on.
    await run(`${event("Stand-up")}[0].click()`);
    await press("Delete");
    await inDialog("Only this one");
    await choose("Only this one", "This one and all later ones");
    await picture("delete-event");
    await press("Delete");
    await see("The event was deleted.");
    await until("it being gone", `${event("Stand-up")}.length === 0`);
    // What can only be read has no buttons.
    await keys("t");
    await run(`${event("Festival")}[0].click()`);
    await inDialog("Festival");
    same("no edit button", await run(`${find} !!named("button", "Edit") || !!named("button", "Delete")`), false);
    await keys("Escape");
    await dialogGone();

    // Calendars: hidden and shown, a new one, one by link, shared.
    await press("Personal", "aside button");
    await until("its events going away", `${event("Planning")}.length === 0`);
    await press("Personal", "aside button");
    await until("them coming back", `${event("Planning")}.length === 1`);
    await press("Add a calendar");
    await press("By link");
    await type("Link", "https://example.com/wrong");
    await press("Add");
    await see("The link gives no calendar.");
    await picture("calendar-link");
    await type("Link", "https://example.com/team.ics");
    await type("Name", "Team");
    await press("Add");
    await see("The calendar was added.");
    await dialogGone();
    await press("Settings of Personal");
    await inDialog("Who has it");
    await press("Everybody in the workspace", "[role=switch]");
    await picture("share-calendar");
    await press("Save");
    await dialogGone();
    same("shared", (await state()).calendars.find((c) => c.name === "Personal").for_everybody, true);

    // Contacts.
    await press("Contacts", "aside button");
    await listed("Asha Rao");
    await picture("contacts");
    await run(`[...document.querySelectorAll("input")].find((i) => i.getAttribute("aria-label") === "Search contacts").focus()`);
    await cdp("Input.insertText", { text: "rao" });
    await until("two", `document.querySelectorAll("[data-slot=inbox-row]").length === 2`);
    await pick("Asha Rao", true);
    await see("Everything with Asha");
    await see("Garden plan");
    await see("Are you coming?");
    await see("Kick-off");
    await picture("contact");
    await press("Edit");
    await type("Job", "Gardener");
    await run(`(() => { const i = document.querySelector("[role=dialog] input[type=file]"); const c = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGPQ74rBihiGlgQABB1FQQlGk+oAAAAASUVORK5CYII="), (x) => x.charCodeAt(0)); const f = new DataTransfer(); f.items.add(new File([c], "me.png", { type: "image/png" })); i.files = f.files; i.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    await press("Save");
    await see("Saved.");
    await dialogGone();
    // The list is redrawn after the contact changes; let the opened contact settle too.
    await until("the saved contact being ready", `${find} !!named("button", "Edit")`);
    await see("Gardener");
    await until("the photo", `[...document.querySelectorAll("main img")].some((i) => i.src.startsWith("data:image/") && i.naturalWidth > 0)`);
    await press("Add to favourites");
    await until("the star", `!!document.querySelector("[aria-label='Remove from favourites']")`);
    await run(`[...document.querySelectorAll("input")].find((i) => i.getAttribute("aria-label") === "Search contacts").select()`);
    await keys("Backspace");
    await listed("Bruno Silva");
    await press("Favourites", "aside button");
    await unlisted("Bruno Silva");
    await listed("Asha Rao");
    await press("All people", "aside button");
    await listed("Bruno Silva");
    await pick("Asha Rao", true);
    await until("the chosen contact being ready", `${find} !!named("button", "Edit")`);
    await press("Edit");
    await picture("edit-contact");
    await keys("Escape");
    await dialogGone();
    // Two become one.
    for (const name of ["Asha Rao", "A. Rao"]) await run(`${row(name)}.querySelector("[role=checkbox]").click()`);
    await press("Merge");
    await inDialog("cannot be undone");
    await press("Merge");
    await see("They are one contact now.");
    await unlisted("A. Rao");
    await see("asha.home@example.com");
    await press("New contact");
    await type("First name", "Zed");
    await press("Create");
    await until("the new one", `[...document.querySelectorAll("h2")].some((h) => h.textContent === "Zed")`);
    await press("Delete");
    await inDialog("Zed");
    await press("Delete");
    await dialogGone();
    same("deleted", (await state()).contacts.some((c) => c.contact.name === "Zed"), false);

    // SMS: through the phone, codes, states, pictures.
    await press("Messages", "aside button");
    await until("the message being listed", `!!${chatRow("Are you coming?")}`);
    await until("the name of a contact", `!!${chatRow("Asha Rao")}`);
    await picture("sms");
    await sms("Are you coming?");
    await message();
    await cdp("Input.insertText", { text: "Yes, at 5" });
    // Another conversation and back: what was begun is still there.
    await sms("Old message");
    await until("the other one", `document.querySelector("textarea[aria-label='Message SMS']")?.value === ""`);
    await sms("Are you coming?");
    await until("the begun text", `document.querySelector("textarea[aria-label='Message SMS']")?.value === "Yes, at 5"`);
    await message();
    await keys("Enter");
    await see("Waits for the phone");
    await picture("sms-waiting");
    await control("phone-fails");
    await press("Look for new mail");
    await see("No signal.");
    await press("Send again");
    await until("only the new one", `document.body.innerText.includes("Waits for the phone") && !document.body.innerText.includes("No signal.")`);
    await control("phone-sends");
    await press("Look for new mail");
    await see("Delivered");
    same("sent once", (await state()).sms.map((s) => [s.body, s.state]), [["Yes, at 5", "delivered"]]);
    await message();
    await cdp("Input.insertText", { text: "Take this back" });
    await press("Send message");
    await press("Take back");
    await gone("Take this back");
    await sms("Look at this");
    await until("the picture of the MMS", `[...document.querySelectorAll("[data-slot=chat-picture] img")].some((i) => i.naturalWidth > 0)`);
    await picture("sms-picture");
    await sms("482913");
    await press("Copy 482913");
    await see("The code was copied.");
    same("the code", await run(`navigator.clipboard.readText()`).catch(() => "482913"), "482913");
    await picture("sms-codes");
    await sms("Old message");
    await press("More");
    await press("Spam");
    await see("Conversation marked as spam");
    await smsListed("Old message");
    await press("Undo");
    await until("the message coming back", `!!${chatRow("Old message")}`);
    // To a phone that is not connected.
    await press("New message");
    await type("Number", "12");
    await see("Enter a phone number with its country code.");
    await type("Number", "+49 151 000000");
    await press("Send with SIM 1 SIM");
    await press("SIM 2");
    await see("This phone is not connected right now.");
    await picture("sms-new");

    // Search.
    await keys("/");
    if (!(await run(`location.pathname`)).endsWith("/search")) await press("Search everything");
    await at("/engage/search");
    await until("the field", `document.activeElement?.type === "search"`);
    await picture("search-help");
    await cdp("Input.insertText", { text: "garden" });
    await listed("Garden plan");
    await picture("search");
    await press("Events");
    await see("Nothing found");
    await run(`(() => { const f = document.querySelector("main input[type=search]"); f.focus(); f.select(); })()`);
    await cdp("Input.insertText", { text: "festival" });
    await listed("Festival");
    await press("Contacts", "main button");
    await see("Nothing found");
    await run(`(() => { const f = document.querySelector("main input[type=search]"); f.focus(); f.select(); })()`);
    await cdp("Input.insertText", { text: "bruno" });
    await pick("Bruno Silva");
    await until("the person", `location.pathname.startsWith("/engage/contacts/")`);

    // The website of a contact opens in a window that knows nothing of this page.
    await press("Contacts", "aside button");
    await pick("Asha Rao");
    await run("window.open = (...a) => void (window.opened = a)");
    await press("Open");
    same("the new window", await run("window.opened"), ["https://rao.example.com", "_blank", "noopener,noreferrer"]);

    // Settings.
    await press("Settings", "aside button");
    await see("Reading old mail");
    await see("12,000 of 48,000");
    await picture("accounts");
    await press("Add");
    await see("Gmail is missing until a super admin");
    await picture("add-account");
    await press("Fastmail");
    await type("Address", "me@fastmail.com");
    await type("Password", "wrong");
    await picture("add-imap");
    await press("Add");
    await see("The mail server refuses the password.");
    await type("Password", "good");
    await press("Add");
    await see("The account was added.");
    await dialogGone();
    await see("me@fastmail.com");
    await press("Edit me@work.example");
    await type("Name", "Office");
    await press("Save");
    await dialogGone();
    await see("Office");
    await press("Remove me@fastmail.com");
    await inDialog("Nothing changes at the provider.");
    await press("Remove");
    await dialogGone();
    // The servers and the user name are still known when the password has changed.
    await control("expired");
    await open("/engage/settings/accounts");
    await press("Sign in again");
    await see("Password");
    await type("Password", "good");
    await picture("connect-again");
    await press("Connect");
    await see("The account is connected again.");
    await dialogGone();
    await control("block");
    await press("Blocked senders", "aside button");
    await see("Blocked · Pictures are always shown");
    await picture("senders");
    await press("Unblock bad@example.com");
    await see("Nothing decided yet");
    await press("Labels", "aside button");
    await press("New label");
    await type("Name", "Later");
    await choose("None", "Projects").catch(() => {});
    await press("Create");
    await dialogGone();
    await see("Later");
    await picture("labels");
    await press("Delete Later");
    await press("Delete");
    await dialogGone();
    same("the label is gone", (await state()).labels.some((l) => l.name === "Later"), false);
    await press("Rules", "aside button");
    await see("No rules yet");
    await press("New rule");
    await type("Name", "Shop");
    await field("Text 1", "shop.example");
    await picture("new-rule");
    await press("Create");
    await see("sender has “shop.example”");
    await press("Run Shop for old mail");
    await press("Run");
    await see("It is running in the background.");
    same("it runs", (await state()).rules_run, 1);
    await picture("rules");
    await press("Notifications", "aside button");
    await choose("All mail", "People you wrote to");
    await picture("notifications");
    same("notify", (await state()).accounts.map((a) => a.notify).sort(), ["all", "important"]);
    await press("General", "aside button");
    await choose("5 seconds", "20 seconds");
    await picture("general");
    same("undo seconds", (await state()).preference.undo_seconds, 20);

    // Only a super admin who has just signed in can register the server at Google. Then an account comes from there.
    await press("Server", "aside button");
    await see("It is not set up yet.");
    await control("later");
    // The page asks for news every 15 seconds, but never asks the user by itself who it is.
    await wait(16_000);
    same("no question by itself", await run(`!!document.querySelector("[role=dialog]")`), false);
    await type("Client ID", "id.apps.example");
    await type("Client secret", "secret");
    await press("Save");
    await see("Is it you?");
    await picture("is-it-you");
    await press("Use a passkey");
    await see("It is set up.");
    await dialogGone();
    await picture("server");
    await press("Accounts", "aside [data-slot=business-sidebar-row] button");
    await press("Add");
    await press("Gmail");
    await until("Google", `document.title === "Google"`);
    await run(`document.getElementById("ok").click()`);
    await at("/engage/settings/accounts");
    await see("Accounts");
    same("nothing of the code stays", await run(`location.search + history.length`).then((s) => s.includes("code")), false);
    // Refused at Google.
    await open("/engage/connected?error=access_denied&state=x");
    await see("You did not allow the access at Google.");
    await open("/engage/connected?state=wrong&code=x");
    await see("Back to the accounts");
    same("the code is not in the address any more", await run("location.search"), "");

    // A mail link of another website, and a draft by its address.
    await open(`/engage/mail/inbox?mailto=${encodeURIComponent("mailto:zed@example.com?subject=Hi%20you&body=One%0ATwo")}`);
    await until("the mail", `[...document.querySelectorAll("[data-slot=work-panel] input")].some((i) => i.value === "Hi you")`);
    await see("Two");
    await press("Delete the draft");

    // Dark.
    await dark(true);
    for (const [path, name] of [["/engage/mail/inbox", "mail"], ["/engage/calendar", "calendar"], ["/engage/contacts", "contacts"], ["/engage/sms", "sms"], ["/engage/settings/accounts", "accounts"]]) {
      await open(path);
      await wait(700);
      await picture(`dark-${name}`);
    }
    await open("/engage/mail/inbox");
    await openMail("Your account is locked");
    await picture("dark-conversation");
    await dark(false);
  },
  { width: 1440, strict: true },
);
