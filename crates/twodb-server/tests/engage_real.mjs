// Adds an account, reads, answers, undoes, attaches and searches, with the real plugin. Started by engage_real.rs.
import { browser } from "./browser.mjs";
import { tools } from "./engage_tools.mjs";

const { IMAP, SMTP } = process.env;
await browser(async (b) => {
  const t = tools(b);
  const { cdp, find, run, until, see, press, type, open, at, picture, control, js, wait, same, row, listed, inMail, openMail, editor, field, write, say, closed } = t;
  const sent = async () => JSON.parse(await control("sent"));
  const input = async (label, text) => {
    const f = `(() => { ${find} return [...where().querySelectorAll("input")].find((x) => x.getAttribute("aria-label") === ${js(label)}); })()`;
    await until(`a field "${label}"`, `!!${f}`);
    await run(`(() => { const f = ${f}; f.focus(); f.select(); })()`);
    await cdp("Input.insertText", { text });
  };
  await t.signUp();

  // Gmail uses the client with which people sign in to the server, unless there is another one.
  const client = async () => {
    await open("/engage/settings/accounts");
    await press("Add");
    await until("Gmail", `${find} !!named("button", "Gmail")`);
    // Not to the real Google: only the address is of interest.
    await cdp("Network.setBlockedURLs", { urls: ["*accounts.google.com*"] });
    await run(`(() => { const send = window.fetch; window.fetch = async (...a) => { const r = await send(...a); const text = await r.clone().text(); window.asked = text.match(/client_id=([\\w-]+)/)?.[1] ?? window.asked; return window.asked ? new Promise(() => {}) : r; }; })()`);
    await press("Gmail");
    await until("the address", "!!window.asked");
    return run("window.asked");
  };
  same("the client of the server", await client(), "of-the-server");
  await open("/engage/settings/server");
  await see("the same Google client as for signing in");
  await picture("shared-client");
  same("no secret in the page", await run(`document.documentElement.outerHTML.includes("server-secret")`), false);
  await press("Use another client for Engage");
  await type("Client ID", "only-engage");
  await type("Client secret", "x");
  await press("Save");
  await see("It is set up.");
  same("the other client", await client(), "only-engage");
  await open("/engage/settings/server");
  await press("Use the one of the server");
  await see("the same Google client as for signing in");
  same("the client of the server again", await client(), "of-the-server");

  // The account: first with a wrong password.
  await open("/engage/settings/accounts");
  await press("Add");
  await press("Another mail server");
  await type("Address", "u@me.example");
  await type("Your name", "Asha Rao");
  await type("Password", "wrong");
  await input("Incoming (IMAP) address", "127.0.0.1");
  await input("Incoming (IMAP) port", IMAP);
  await input("Outgoing (SMTP) address", "127.0.0.1");
  await input("Outgoing (SMTP) port", SMTP);
  await type("User name", "u");
  await press("Add");
  await until("the refusal", `!!document.querySelector("[role=dialog] [role=alert], [role=dialog] [data-slot=alert]")`);
  await type("Password", "pw");
  await press("Add");
  await see("The account was added.");
  await until("the dialog closing", `!document.querySelector("[role=dialog]")`);

  // Old mail is there, and what was read there is read here.
  await open("/engage/mail/inbox");
  await listed("Garden plan");
  await listed("Lunch");
  same("read or not", await run(`[!!${row("Garden plan")}.dataset.unread, !!${row("Lunch")}.dataset.unread]`), [true, false]);
  await picture("real-inbox");

  // Reading: the picture inside the mail comes from the storage, the script is gone, the file can be saved.
  await openMail("Garden plan");
  await inMail("the text", `d.body.innerText.includes("beds for spring")`);
  await inMail("the picture inside the mail", `d.querySelector("img").naturalWidth === 8`);
  same("no script", await run(`String(window.hacked)`), "undefined");
  await until("it being read", `!${row("Garden plan")}.dataset.unread`);
  await run(`(() => { window.links = []; const old = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { window.links.push(this.href); }; window.putBack = () => (HTMLAnchorElement.prototype.click = old); })()`);
  await run(`[...document.querySelectorAll("main button")].find((x) => x.textContent.includes("seeds.txt")).click()`);
  await until("the link to the file", `window.links.length === 1`);
  const file = await run(`(async () => { const r = await fetch(window.links[0]); return [await r.text(), r.headers.get("content-type")]; })()`);
  same("the file", file, ["tomatoes and beans", "text/plain"]);
  await run(`window.putBack()`);
  await picture("real-conversation");

  // An answer: sent, taken back, changed, with a file, and sent for good.
  await press("Answer");
  await until("the editor", `!!${editor}`);
  await say("Beans would be good. ");
  await see("Saved");
  await press("Send");
  await closed();
  await press("Undo");
  await until("the draft being back", `!!${editor}?.textContent.includes("Beans would be good")`);
  await run(`(() => { const i = document.querySelector("[data-slot=work-panel] input[type=file]"); const t = new DataTransfer(); t.items.add(new File(["a map of the garden"], "map.txt", { type: "text/plain" })); i.files = t.files; i.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await until("the file", `!!document.querySelector("[data-slot=work-panel] [aria-label='Remove map.txt']") && !document.querySelector("[data-slot=work-panel] [role=progressbar]")`);
  await say("Carrots too. ");
  await see("Saved");
  await picture("real-answer");
  same("nothing went out", await sent(), []);
  await press("Send");
  await closed();
  for (let i = 0; i < 100 && !(await sent()).length; i++) await wait(200);
  const [mail] = await sent();
  for (const part of ["Subject: Re: Garden plan", "In-Reply-To: <garden@else.example>", "filename=\"map.txt\"", "Carrots too.", btoa("a map of the garden")]) if (!mail.includes(part)) throw new Error(`${part} is not in the mail: ${mail}`);
  await open("/engage/mail/sent");
  await listed("Garden plan");
  await openMail("Garden plan");
  await see("map.txt");

  // His answer arrives by itself, into the same conversation.
  await control("answer");
  await open("/engage/mail/inbox");
  // The page asks every 15 seconds.
  for (let i = 0; i < 150 && !(await run(`!!${row("Garden plan")}?.dataset.unread`)); i++) await wait(200);
  same("the answer is new", await run(`!!${row("Garden plan")}?.dataset.unread`), true);
  await openMail("Garden plan");
  await until("the answer", `document.querySelector("main").innerText.includes("Peas as well") || [...document.querySelectorAll("iframe")].some((f) => f.contentDocument?.body?.innerText.includes("Peas as well"))`);
  same("one conversation", await run(`document.querySelectorAll("[data-slot=inbox-row]").length`), 2);

  // Moved away and back.
  await press("Archive", "main button");
  await until("it going away", `!${row("Garden plan")}`);
  await press("Undo");
  await listed("Garden plan");

  // Searching: in a file name nothing, in the text the right one.
  for (const [text, found] of [["harbour", ["Lunch"]], ["from:bruno carrots", []], ["beans", ["Garden plan"]], ["has:file", ["Garden plan"]], ["nowhere", []]]) {
    await open("/engage/search?q=" + encodeURIComponent(text));
    if (found.length) await listed(found[0]);
    else await wait(1000);
    same(`found with ${text}`, await run(`[...document.querySelectorAll("[data-slot=inbox-row]")].map((r) => ["Lunch", "Garden plan"].find((n) => r.textContent.includes(n)))`), found);
  }
  await picture("real-search");

  // A new mail to somebody else, with nobody forgotten.
  await open("/engage/mail/inbox");
  await write();
  await field("To", "carla@else.example");
  await field("Subject", "Harbour");
  await say("At noon");
  await press("Send");
  await closed();
  for (let i = 0; i < 100 && (await sent()).length < 2; i++) await wait(200);
  same("two mails went out", (await sent()).length, 2);
  await wait(500);
  same("nothing went wrong", b.problems, []);
  await at("/engage/mail/inbox");
}, { width: 1440 });
