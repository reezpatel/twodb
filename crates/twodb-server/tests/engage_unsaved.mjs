// What was written is not lost, and undo works, also with a slow or broken server.
import { browser } from "./browser.mjs";
import { tools } from "./engage_tools.mjs";

await browser(
  async (b) => {
    const t = tools(b);
    const { cdp, run, until, see, gone, press, open, at, picture, control, wait, same, state, keys, row, listed, unlisted, editor, field, draft, write, say, closed, openMail, pick } = t;
    await t.signUp();
    await open("/engage");
    await listed("Garden plan");

    // Closed right after the last key: it is saved anyway, and opens again with everything.
    await write();
    await field("Subject", "Quick");
    await say("Typed and closed at once");
    await press("Close");
    await closed();
    await wait(400);
    same("saved when closed", (await draft("Quick")).html.includes("Typed and closed at once"), true);
    await press("Drafts", "aside button");
    await pick("Quick");
    await until("the text", `${editor}?.textContent === "Typed and closed at once"`);

    // Escape closes it, from the subject too, and saves.
    await field("Subject", "Quick two");
    await keys("Escape");
    await closed();
    await wait(400);
    same("saved after Escape", !!(await draft("Quick two")), true);

    // The save fails: it says so, and tries again until it works.
    await write();
    await field("Subject", "Broken disk");
    await control("fail-saves");
    await say("First text");
    await see("Not saved");
    await picture("not-saved");
    await control("works");
    await until("it being saved later", `document.querySelector("[data-slot=work-panel]").innerText.includes("Saved")`);
    same("the text arrived", (await draft("Broken disk")).html.includes("First text"), true);

    // Closed while saving is not possible: it is kept, shown among the drafts, and other pages do not lose it.
    await control("fail-saves");
    await say("Second text ");
    await press("Close");
    await see("The draft was not saved: The disk is full.");
    await press("Drafts", "aside button");
    await listed("Not saved: The disk is full.");
    await picture("drafts-not-saved");
    await press("Contacts", "aside button");
    await at("/engage/contacts");
    await press("Mail", "aside button");
    await press("Drafts", "aside button");
    await pick("Broken disk");
    await until("both texts", `${editor}?.textContent.includes("Second text")`);
    await control("works");
    await until("it being saved", `document.querySelector("[data-slot=work-panel]").innerText.includes("Saved")`);
    same("nothing is missing", (await draft("Broken disk")).html.includes("Second text"), true);
    await press("Close");
    await closed();

    // A new one that never reached the server, also after choosing other spaces.
    await control("fail-saves");
    await write();
    await field("Subject", "Never saved");
    await say("Only here");
    await press("Close");
    await see("The draft was not saved");
    await press("Drafts", "aside button");
    await listed("Never saved");
    await control("works");
    await pick("Never saved");
    await until("the text", `${editor}?.textContent === "Only here"`);
    await until("it being saved", `document.querySelector("[data-slot=work-panel]").innerText.includes("Saved")`);
    await press("Close");
    await closed();

    // It only turns out that it could not be saved while the drafts are on the screen already.
    await control("slow");
    await control("fail-saves");
    await write();
    await field("Subject", "Too late");
    await press("Close");
    await closed();
    await press("Drafts", "aside button");
    await until("the drafts", `[...document.querySelectorAll("h1")].some((h) => h.textContent === "Drafts")`);
    await listed("Too late");
    await control("works");
    await pick("Too late");
    await until("it being saved", `document.querySelector("[data-slot=work-panel]").innerText.includes("Saved")`);
    await press("Delete the draft");
    await see("The draft was deleted."); // it comes only when the server has answered
    await gone("Undo"); // so that a later one is meant

    // Not saved when it was closed, and opened, saved and deleted later: nothing brings it back.
    await control("fail-saves");
    await write();
    await field("Subject", "Comes back");
    await press("Close");
    await see("The draft was not saved");
    await press("Drafts", "aside button");
    await pick("Comes back");
    await control("works");
    await until("it being saved", `document.querySelector("[data-slot=work-panel]").innerText.includes("Saved")`);
    await gone("The draft was not saved");
    await press("Delete the draft");
    await see("The draft was deleted.");
    await wait(7000); // longer than it waits before trying again
    same("it stays deleted", await draft("Comes back"), undefined);

    // Without being opened again, it is saved as soon as that is possible.
    await control("fail-saves");
    await write();
    await field("Subject", "By itself");
    await press("Close");
    await see("The draft was not saved");
    await control("works");
    await gone("Not saved:");
    same("saved by itself", !!(await draft("By itself")), true);

    // Opened again while it is still being saved: the text is there, and nobody asks about another device.
    await pick("By itself");
    await until("the editor", `!!${editor}`);
    await control("slow");
    await say("Kept");
    await press("Close");
    await closed();
    await pick("By itself");
    await until("the text", `${editor}?.textContent === "Kept"`);
    await say("More ");
    await until("it being saved", `document.querySelector("[data-slot=work-panel]").innerText.includes("Saved")`);
    await control("works");
    same("both texts", /More/.test((await draft("By itself")).html) && /Kept/.test((await draft("By itself")).html), true);
    same("no question", await run(`document.body.innerText.includes("changed on another device")`), false);
    await press("Close");
    await closed();

    // Leaving the page: the browser asks while something is only here, and does not ask otherwise.
    const asks = `!window.dispatchEvent(new Event("beforeunload", { cancelable: true }))`;
    same("nothing to lose", await run(asks), false);
    await write();
    await field("Subject", "Leaving");
    await say("Almost lost");
    same("the browser asks", await run(asks), true);
    // Going to another tab saves at once.
    await run(`(() => { Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true }); document.dispatchEvent(new Event("visibilitychange")); delete document.visibilityState; })()`);
    await wait(400);
    same("saved in the background", !!(await draft("Leaving")), true);
    same("nothing to lose any more", await run(asks), false);

    // Sent or deleted on another device: the text goes on in a new draft.
    await control("gone-draft");
    await say("Still mine ");
    await see("This draft was sent or deleted on another device");
    await picture("gone-draft");
    await press("Keep what is here");
    await see("This is a new draft now.");
    await until("the text", `${editor}?.textContent.includes("Still mine")`);
    await until("it being saved", `document.querySelector("[data-slot=work-panel]").innerText.includes("Saved")`);
    same("it is there again", (await state()).drafts.filter((d) => d.subject === "Leaving" && d.html.includes("Still mine")).length, 1);

    // Deleting a draft can be undone; while its first save is on the way, none is left behind.
    await press("Delete the draft");
    await closed();
    await see("The draft was deleted.");
    same("it is deleted", await draft("Leaving"), undefined);
    await press("Undo");
    await until("the text being back", `${editor}?.textContent.includes("Still mine")`);
    await gone("Undo");
    await press("Delete the draft");
    await see("The draft was deleted.");
    await gone("Undo");
    await control("slow");
    await write();
    await field("Subject", "Half saved");
    await see("Saving…");
    await press("Delete the draft");
    await wait(2500);
    await control("works");
    same("nothing is left", await draft("Half saved"), undefined);

    // Typing while a save is on its way loses nothing.
    await control("slow");
    await write();
    await field("Subject", "Slow");
    await say("one");
    await see("Saving…");
    await cdp("Input.insertText", { text: " two" });
    await until("both being saved", `document.querySelector("[data-slot=work-panel]").innerText.includes("Saved")`);
    await wait(3500);
    same("both words", (await draft("Slow")).html.includes("one two"), true);
    await control("works");

    // A file that did not arrive can be tried again.
    await cdp("Network.enable");
    await cdp("Network.setBlockedURLs", { urls: ["*127.0.0.1*files/*"] });
    await run(`(() => { const i = document.querySelector("[data-slot=work-panel] input[type=file]"); const f = new DataTransfer(); f.items.add(new File(["x".repeat(500)], "again.txt", { type: "text/plain" })); i.files = f.files; i.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    await see("The file storage cannot be reached.");
    await field("To", "a@example.com");
    await press("Send");
    await see("Remove the file that could not be attached, or try it again.");
    await picture("file-failed");
    await cdp("Network.setBlockedURLs", { urls: [] });
    await press("Try again.txt again");
    await until("the file being there", `!document.querySelector("[aria-label='Try again.txt again']") && !document.querySelector("[role=progressbar]")`);
    same("it is stored once", (await state()).files.filter((f) => f.name === "again.txt").map((f) => f.stored), [500]);
    b.problems.length = 0;

    // Without a subject it asks.
    await field("Subject", "");
    await press("Send");
    await see("Send it without a subject?");
    await press("Cancel");
    await field("Subject", "Slow");

    // The session ends while writing: the page stays, and so does the text.
    await say("before the end ");
    await control("sign-out");
    await see("You are signed out");
    await picture("signed-out");
    same("the page is still there", await run(`location.pathname.startsWith("/engage") && ${editor}.textContent.includes("before the end")`), true);
    await press("Continue");
    // Signed in again, as in another tab.
    await run(`(async () => {
      const auth = async (step, body) => (await fetch("/api/auth/" + step, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
      await auth("begin", {});
      const { publicKey } = await auth("passkey/ask", {});
      const got = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(publicKey) });
      await auth("passkey/check", got.toJSON());
      await auth("enter", {});
    })()`);
    await say("after it ");
    await until("it being saved", `document.querySelector("[data-slot=work-panel]").innerText.includes("Saved")`);
    same("everything is there", (await draft("Slow")).html.includes("after it"), true);
    await press("Close");
    await closed();

    // Undo right after a change that is still on its way: the server ends as it began.
    await open("/engage/mail/inbox");
    await listed("Garden plan");
    await control("first-is-slow");
    await run(`${row("Offers of the week")}.querySelector("[role=checkbox]").click()`);
    await press("Archive", "[role=toolbar] button");
    await unlisted("Offers of the week");
    await press("Undo");
    await listed("Offers of the week");
    await wait(3500);
    await control("works");
    same("in this order", JSON.parse(await control("changes")).slice(-2).map((c) => c.place), ["archive", "inbox"]);
    await press("Look for new mail");
    await wait(500);
    await listed("Offers of the week");

    // One mail of a conversation into the trash, and back.
    await openMail("Garden plan");
    await press("More for this mail");
    await press("Move this mail to the trash", "[role=menuitem]");
    await see("1 mail in the trash");
    await press("Undo");
    await gone("1 mail in the trash");

    // Nothing of it is kept in the browser. The worker is only for reminders, and stores nothing.
    const kept = await run(`(async () => ({ local: Object.keys(localStorage).filter((k) => !k.startsWith("engage-")), session: Object.keys(sessionStorage).filter((k) => k !== "twodb-back"), db: (await indexedDB.databases()).map((d) => d.name), caches: await caches.keys(), workers: (await navigator.serviceWorker.getRegistrations()).map((r) => new URL(r.scope).pathname), values: Object.entries(localStorage).filter(([k]) => k.startsWith("engage-")).map(([, v]) => v).join(" ") }))()`);
    same("nothing is kept", [kept.local, kept.session, kept.db, kept.caches, kept.workers], [[], [], [], [], ["/engage/"]]);
    if (!/^[0-9A-Z ]*$/.test(kept.values)) throw new Error("more than ids is kept: " + kept.values);
  },
  { width: 1440, strict: true },
);
