// Drives a real browser through Engage. Started by engage.rs with the addresses it needs.
import { browser } from "./browser.mjs";
import { tools } from "./engage_tools.mjs";

const { TRAP } = process.env;
await browser(async (b) => {
  const t = tools(b);
  const { cdp, find, run, until, see, gone, press, open, at, picture, control, js, wait, same, state, keys, click, clickAt, row, listed, unlisted, frame, mail, inMail, openMail, pick, editor, field, draft } = t;

  await t.signUp();

  // Mail: the list only draws what is seen, and loads more while scrolling.
  await open("/engage");
  await at("/engage/mail/inbox");
  await listed("Garden plan");
  await until("the title", `/^\\(\\d+\\) Engage$/.test(document.title)`);
  await picture("mail");
  same("rows drawn at once", await run(`document.querySelectorAll("[data-slot=inbox-row]").length < 40`), true);
  for (let i = 0; i < 6; i++) {
    await run(`document.querySelector("[data-slot=virtual-list]").scrollTop = 1e9`);
    await wait(150);
  }
  await until("more being loaded", `Number(document.querySelector("[role=listitem]").getAttribute("aria-setsize")) >= 250`);
  same("rows drawn after scrolling", await run(`document.querySelectorAll("[data-slot=inbox-row]").length < 40`), true);
  await run(`document.querySelector("[data-slot=virtual-list]").scrollTop = 0`);

  // A conversation: the last mail is open, its quote folded, the picture inside it is shown.
  await openMail("Garden plan");
  await inMail("the picture inside the mail", `d.querySelector("img").naturalWidth === 8`);
  await until("the label", `document.querySelector("main").innerText.includes("Launch")`);
  same("the quote is folded", await run(`${mail}.querySelector("details.fold").open`), false);
  const small = await run(`${frame}.getBoundingClientRect().height`);
  await run(`${mail}.querySelector("details.fold > summary").click()`);
  await until("the frame growing", `${frame}.getBoundingClientRect().height > ${small + 20}`);
  same("the frame needs no scrolling", await run(`${mail}.documentElement.scrollHeight <= ${frame}.clientHeight + 1`), true);
  await until("it being read", `!${row("Garden plan")}.dataset.unread`);
  await see("photo.png");
  await see("to me, Bruno Silva");
  await picture("conversation");

  // A mail that attacks. The made-up server cleans nothing, so only the page protects.
  await openMail("Look at this");
  await inMail("the mail being shown", `d.querySelector("#attack-end")`);
  await wait(1500);
  same("the script did not run", await run(`String(window.hacked)`), "undefined");
  same("the title", await run(`/^\\(\\d+\\) Engage$/.test(document.title)`), true);
  same("nothing was loaded", await control("asked"), "");
  same("the frame is still the mail", await run(`${frame}.contentWindow.location.href`), "about:srcdoc");
  const rules = await run(`${frame}.getAttribute("sandbox")`);
  if (/allow-scripts|allow-top|allow-forms|allow-modals/.test(rules)) throw new Error("the frame may do too much: " + rules);
  // The rules of the page around it count too, so nobody would notice if this one were missing.
  same("the policy of the frame", await run(`${mail}.querySelector("meta[http-equiv=Content-Security-Policy]").content`), "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'");
  same("nothing dangerous is left", await run(`${mail}.querySelectorAll("script, iframe, object, embed, form, input, base, link, meta[http-equiv=refresh], video, audio, use, [onload], [onerror], [onclick], [srcset], [background]").length`), 0);
  same("odd links lead nowhere", await run(`[..."js data".split(" ")].map((n) => ${mail}.getElementById(n + "-link").hasAttribute("href"))`), [false, false]);
  same("every link opens a new window", await run(`[...${mail}.querySelectorAll("a[href]")].every((a) => a.target === "_blank" && a.rel === "noopener noreferrer")`), true);
  same("the real address is shown", await run(`${mail}.getElementById("self-link").title`), TRAP + "/landing?from=self");
  const size = await run(`(() => { const [f, p] = [${frame}.getBoundingClientRect(), ${frame}.closest("main").getBoundingClientRect()]; return { inside: f.left >= p.left && f.right <= p.right, height: f.height }; })()`);
  if (!size.inside || size.height > 30_000) throw new Error("the frame is too large: " + js(size));
  await wait(300);
  same("the height is steady", await run(`${frame}.getBoundingClientRect().height`), size.height);
  await picture("attack");
  // A script given to the frame from outside does not run either, and the policy stops what got through.
  await run(`(() => { const d = ${mail}; const s = d.createElement("script"); s.textContent = "parent.hacked = 1"; d.body.append(s); const i = d.createElement("img"); i.src = ${js(TRAP)} + "/later.png"; d.body.append(i); d.body.insertAdjacentHTML("beforeend", '<p onclick="parent.hacked = 2" id="late">x</p>'); d.getElementById("late").click(); })()`);
  await wait(300);
  same("nothing runs later", await run(`String(window.hacked)`), "undefined");
  same("nothing is loaded later", await control("asked"), "");
  same("only the policies complained", b.problems.every((p) => /Content Security Policy|sandbox/i.test(p)), true);
  b.problems.length = 0;

  // Pictures from the internet: only after asking, and through the server.
  await openMail("Offers of the week");
  await see("The Newsletter");
  same("no picture was asked for", (await state()).images, []);
  same("there is none", await run(`${mail}.querySelector("img").hasAttribute("src")`), false);
  await picture("pictures-blocked");
  await press("Show them");
  await inMail("the pictures", `[...d.images].every((i) => i.src.startsWith("data:image/png"))`);
  same("the server was asked", (await state()).images.sort(), [TRAP + "/offer.png", TRAP + "/pixel.gif"]);
  same("the page did not ask itself", await control("asked"), "");
  await openMail("Garden plan");
  await openMail("Offers of the week");
  await until("the button being back", `${find} !!named("button", "Show them")`);
  await press("Always for this sender");
  await inMail("the pictures", `[...d.images].every((i) => i.src.startsWith("data:image/png"))`);
  same("it is remembered", (await state()).senders, [["news@shop.example", true, null]]);

  // A link opens a window that knows nothing of this page.
  await click(`${frame}`); // focus, away from links
  const link = await run(`(() => { const f = ${frame}.getBoundingClientRect(), r = ${mail}.getElementById("offer-link").getBoundingClientRect(); return [f.left + r.left + r.width / 2, f.top + r.top + r.height / 2]; })()`);
  await clickAt(...link);
  let other;
  for (let i = 0; i < 40 && !other; i++, await wait(50)) other = (await b.pages()).find((p) => p.url.includes("/landing"));
  if (!other) throw new Error("the link did not open");
  same("the new window has no way back", await b.runIn(other, `[String(window.opener), document.referrer]`), ["null", ""]);
  await b.shut(other);

  // Unsubscribing, with a question before.
  await press("Unsubscribe");
  await see("learns that you do not want");
  await press("Unsubscribe");
  await see("You are unsubscribed.");
  same("unsubscribed", (await state()).unsubscribed, 1);

  // A sender that is not who they say: a warning, and no pictures.
  await openMail("Your account is locked");
  await until("a warning", `[...document.querySelectorAll("[role=alert], [data-slot=alert]")].some((a) => /bank\\.example/.test(a.textContent))`);
  await picture("doubt");

  // An invitation.
  await openMail("Invitation: Kick-off");
  await see("Kick-off");
  await picture("invitation");
  await press("Yes");
  await until("the answer", `document.querySelector('[aria-label="Your answer"] [aria-pressed=true]')?.textContent.trim() === "Yes"`);
  same("the answer is kept", (await state()).events.find((e) => e.title === "Kick-off").guests[0].answer, "Yes");

  // Long conversations: only the last texts come at once.
  await openMail("A long talk");
  await inMail("the last text", `d.body.innerText.includes("Message number 25")`);
  await run(`[...document.querySelectorAll("button")].find((x) => /mail from Bruno Silva/.test(x.getAttribute("aria-label") ?? "")).click()`);
  await until("an old text", `[...document.querySelectorAll("iframe")].some((f) => f.contentDocument?.body?.innerText.includes("Message number 0 "))`);

  // With the keyboard only.
  await open("/engage/mail/inbox");
  await listed("Garden plan");
  const now = `document.querySelector("[data-slot=inbox-row][data-current]")?.textContent`;
  await keys("j");
  await until("the first row", `${now}.includes("Garden plan")`);
  await keys(["j", "j", "k"]);
  await until("the second row", `${now}.includes("Offers of the week")`);
  await keys(["x", "j", "x"]);
  await see("2 selected");
  await picture("selected");
  await keys("e");
  await see("2 conversations archived");
  await unlisted("Offers of the week");
  await unlisted("Look at this");
  await keys("z");
  await listed("Offers of the week");
  await listed("Look at this");
  await keys("Escape");
  await wait(1500);
  await listed("Offers of the week"); // still there after it was read again
  await keys(["g", "c"]);
  await at("/engage/calendar");
  await until("the calendar", `!!document.querySelector("[data-slot=time-grid]")`); // the address changes first
  await keys(["g", "i"]);
  await at("/engage/mail/inbox");
  await until("the inbox", `!document.querySelector("[data-slot=time-grid]")`);
  await listed("Garden plan");
  await keys("j");
  await keys("Enter");
  await until("the mail being open", `/^\\/engage\\/mail\\/inbox\\/./.test(location.pathname)`);
  await see("photo.png");
  await keys("U");
  await until("it being unread again", `location.pathname === "/engage/mail/inbox" && ${row("Garden plan")}.dataset.unread === "true"`);
  await keys("?");
  await see("They work while you are not typing.");
  await picture("help");
  await keys("Escape");

  // What the server refuses is put back, and said.
  await control("refuse");
  await run(`${row("Offers of the week")}.querySelector("[role=checkbox]").click()`);
  await press("Trash", "[role=toolbar] button");
  await see("The change was refused by the test.");
  // And with it "undo", which would do something else now. Messages go away by themselves too, but not so soon.
  await wait(300);
  same("no undo", await run(`${find} !!named("button", "Undo")`), false);
  await listed("Offers of the week");
  await control("accept");
  // Also if the list cannot be read again to see how it is.
  await keys("Escape");
  await control("fail-all");
  await run(`${row("Offers of the week")}.querySelector("[role=checkbox]").click()`);
  await press("Archive", "[role=toolbar] button");
  await see("The server has a problem right now.");
  await listed("Offers of the week");
  await control("works");

  // Shift selects everything in between; labels.
  await keys("Escape");
  await run(`${row("Garden plan")}.querySelector("[role=checkbox]").click()`);
  await run(`${row("Your account is locked")}.querySelector("[role=checkbox]").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey: true }))`);
  await see("4 selected");
  await press("Labels", "[role=toolbar] button");
  await picture("labels-menu");
  await press("Invoices", "[role=menuitemcheckbox]");
  await see("“Invoices” added");
  await press("Undo");
  await until("the label going away", `!${row("Look at this")}.textContent.includes("Invoices")`);
  await keys("Escape");

  // Only unread, a label, an account, and lists that are empty.
  await run(`document.querySelector("[role=switch][aria-label='Only unread']").click()`);
  await until("only unread ones", `(() => { const all = [...document.querySelectorAll("[data-slot=inbox-row]")]; return all.length > 5 && all.every((r) => r.dataset.unread); })()`);
  await press("Launch", "aside button");
  await until("one conversation", `document.querySelectorAll("[data-slot=inbox-row]").length === 1`);
  await press("Snoozed", "aside button");
  await see("Nothing here");
  await press("Spam", "aside button");
  await listed("Win a car");

  // New mail appears by itself, and with the button.
  await press("Inbox", "aside button");
  await listed("Garden plan");
  await control("mail");
  await press("Look for new mail");
  await listed("It just arrived");
  const before = Number(await control("calls"));
  await wait(16_000);
  if (Number(await control("calls")) <= before) throw new Error("it does not ask by itself");

  // Files: a picture and a PDF open here, without running anything.
  await openMail("Garden plan");
  await press("Open photo.png");
  await until("the picture", `[...document.querySelectorAll("[role=dialog] img")].some((i) => i.naturalWidth === 8)`);
  await picture("file-picture");
  await keys("Escape");
  await gone("74 B\nClose");
  await press("Open report.pdf");
  await until("the page of the PDF", `(() => { const c = document.querySelector("[role=dialog] canvas"); return !!c && c.width > 0 && new Uint32Array(c.getContext("2d").getImageData(0, 0, c.width, c.height).data.buffer).some((x) => x === 0xff000000); })()`);
  await picture("file-pdf");
  await keys("Escape");
  same("still nothing was loaded", await control("asked"), "");

  // Writing.
  await open("/engage/mail/inbox");
  await listed("Garden plan");
  await keys("c");
  await until("the editor", `!!${editor}`);
  await until("the first field", `document.activeElement?.getAttribute("aria-label") === "To"`);
  await cdp("Input.insertText", { text: "ash" });
  await until("suggestions", `document.querySelectorAll("[role=option]").length >= 1`);
  await picture("write-suggestions");
  await keys("Enter");
  await until("the person", `!!document.querySelector("[aria-label^='Remove Asha']")`);
  await field("To", "not an address");
  await keys("Enter");
  await field("Subject", "Seeds");
  await run(`${editor}.focus()`);
  await cdp("Input.insertText", { text: "Hello " });
  await press("Bold");
  await cdp("Input.insertText", { text: "world" });
  await until("bold text", `${editor}.querySelector("strong")?.textContent === "world"`);
  // Saved 2 seconds after the last key, and once.
  same("not saved yet", (await state()).drafts.length, 0);
  await see("Saved");
  const first = await draft("Seeds");
  if (!first.html.includes("<strong>world</strong>") || !first.html.includes("TwoDB")) throw new Error("the text or the signature is missing: " + first.html);
  same("one save", await control("saves"), "1");
  await picture("write");
  await press("Send");
  await see("“not an address” is no address.");
  await press("Remove not an address");

  // A file, straight to S3, with its progress.
  await control("slow-upload");
  await run(`(() => { const i = document.querySelector("[data-slot=work-panel] input[type=file]"); const t = new DataTransfer(); t.items.add(new File(["x".repeat(3000)], "plan.txt", { type: "text/plain" })); i.files = t.files; i.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await until("the progress", `!!document.querySelector("[role=progressbar][aria-label='Sending plan.txt']")`);
  await press("Send");
  await see("Wait until all files are attached.");
  await until("the file being sent", `!document.querySelector("[role=progressbar]")`);
  same("the file is stored", (await state()).files, [{ name: "plan.txt", stored: 3000, copy: null, content_id: null }]);

  // Changed on another device: nothing is lost without asking.
  await control("edit-draft");
  await run(`${editor}.focus()`);
  await cdp("Input.insertText", { text: "!" });
  await see("This draft was changed on another device");
  await picture("write-conflict");
  await press("Take the other one");
  await until("the other text", `${editor}?.textContent === "Written on the phone"`);
  await control("edit-draft");
  await run(`${editor}.focus()`);
  await cdp("Input.insertText", { text: "Mine: " });
  await see("This draft was changed on another device");
  await press("Keep what is here");
  await see("Saved");
  if (!(await draft("Seeds")).html.includes("Mine: ")) throw new Error("my text was lost");

  // Sent with Ctrl+Enter, taken back, and sent.
  await run(`${editor}.focus()`);
  await keys("Enter", 2);
  await until("the panel closing", `!document.querySelector("[data-slot=work-panel]")`);
  same("it waits", (await draft("Seeds")).state, "queued");
  await press("Undo");
  await until("the draft being back", `!!${editor}?.textContent.includes("Mine")`);
  same("it is a draft again", (await draft("Seeds")).state, "draft");
  await press("Send");
  await until("it being sent", `!document.querySelector("[data-slot=work-panel]")`);
  await wait(6000);
  same("sent", [(await state()).drafts.some((d) => d.subject === "Seeds" && d.state !== "sent")], [false]);

  // An answer has the right people, subject and quote; without a word it leaves nothing behind.
  await openMail("Garden plan");
  await press("Answer all");
  await until("the editor", `!!${editor}`);
  await until("the people", `["Asha Rao", "Bruno Silva"].every((n) => !!document.querySelector("[data-slot=work-panel] [aria-label='Remove " + n + "']"))`);
  same("the subject", await run(`[...document.querySelectorAll("[data-slot=work-panel] input")].find((x) => x.getAttribute("aria-label") === "Subject").value`), "Re: Garden plan");
  await press("The mail that is answered");
  await picture("answer");
  await press("Close");
  await wait(300);
  same("no draft is left", (await state()).drafts.filter((d) => d.subject.startsWith("Re:")).length, 0);

  // Sent without a word of one's own, it is not taken for one that was only opened and closed.
  await press("Answer all");
  await until("the people", `!!document.querySelector("[data-slot=work-panel] [aria-label='Remove Asha Rao']")`);
  // As long as the picture inside the old mail is being copied, it says to wait.
  for (let i = 0; i < 20 && (await run(`!!document.querySelector("[data-slot=work-panel]")`)); i++) {
    await run(`[...document.querySelectorAll("[data-slot=work-panel] button")].find((b) => b.textContent.trim() === "Send" && !b.disabled)?.click()`);
    await wait(500);
  }
  await until("the panel closing", `!document.querySelector("[data-slot=work-panel]")`);
  await wait(500);
  same("it is on its way", (await draft("Re: Garden plan"))?.state, "queued");
  await press("Undo");
  await until("the answer being back", `!!document.querySelector("[data-slot=work-panel] [aria-label='Remove Asha Rao']")`);
  await press("Delete the draft");
  await see("The draft was deleted.");
  await gone("Undo");

  // Forwarding takes the files along.
  await press("Forward");
  await until("the files", `!!document.querySelector("[data-slot=work-panel] [aria-label='Remove report.pdf']")`);
  await until("the copies", `!document.querySelector("[data-slot=work-panel] [role=progressbar]")`);
  same("copies of the files", (await state()).files.filter((f) => f.copy).map((f) => f.name).sort(), ["logo.png", "notes.zip", "photo.png", "report.pdf"]);
  await field("To", "new@example.com");
  await run(`${editor}.focus()`);
  await cdp("Input.insertText", { text: "See below" });
  await press("Send later");
  await press("Another time…", "[role=menuitem]");
  await picture("send-later");
  await press("Send then");
  await until("the panel closing", `!document.querySelector("[data-slot=work-panel]")`);
  const later = await draft("Fwd: Garden plan");
  if (later.state !== "queued" || later.send_at < Date.now() + 3_600_000) throw new Error("not sent later: " + js(later));
  await press("Drafts", "aside button");
  await listed("Waits to be sent");
  await picture("drafts");
  await pick("Waits to be sent");
  await see("It is sent ");
  await press("Change it");
  await until("the editor", `!!${editor}`);
  await press("Delete the draft");
  await see("The draft was deleted.");

  // One that fails is shown.
  await keys("c");
  await until("the editor", `!!${editor}`);
  await field("To", "a@example.com");
  await field("Subject", "This will fail");
  await press("Send");
  await wait(6000);
  await press("Look for new mail");
  await listed("Was not sent: The provider refused it.");
}, { width: 1440, strict: true });
