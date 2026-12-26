// Drives the real app through WebDriver. Started by src-tauri/tests/app/window.rs, which has the server and the mail account.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { looks } from "../../../crates/twodb-server/tests/browser.mjs";

const { ENGAGE_APP, TAURI_DRIVER, WEBKIT_DRIVER, SERVER, PICTURES, IMAP, SMTP, XDOTOOL } = process.env;
const port = 4400 + (process.pid % 500);
const driver = spawn(TAURI_DRIVER, ["--port", String(port), "--native-port", String(port + 500), ...(WEBKIT_DRIVER ? ["--native-driver", WEBKIT_DRIVER] : [])], { stdio: ["ignore", "inherit", "inherit"] });
const replies = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
/** Something that only the test around this can do. */
const please = async (what) => (console.log("do " + what), (await replies.next()).value);
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
let session = "";
const wd = async (method, path, body) => {
  const r = await fetch(`http://127.0.0.1:${port}/session${session}${path}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
  const { value } = await r.json();
  if (value?.error) throw new Error(`${path}: ${value.message}`);
  return value;
};
const js = (script, ...args) => wd("POST", "/execute/sync", { script, args });
const text = () => js("return document.body.innerText");
const same = (what, a, b) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)} instead of ${JSON.stringify(b)}`);
};
async function until(what, f) {
  for (let i = 0; i < 300; i++) {
    const v = await f().catch(() => undefined);
    if (v) return v;
    await pause(100);
  }
  throw new Error(`not seen: ${what}\n${await text().catch((e) => e)}`);
}
const sees = (t) => until(t, async () => (await text()).includes(t));
const FIND = `const [role, name] = arguments; const all = [...document.querySelectorAll(role)].filter((e) => e.checkVisibility() && !e.disabled && ((e.getAttribute("aria-label") ?? "") + "\\n" + e.innerText).includes(name)); return all.at(-1)`;
const id = (e) => Object.values(e)[0];
/** A real click where it is seen. */
async function click(name, role = "button, a, [role=option], [role=button], label") {
  let last = "";
  // Not while it still moves.
  const e = await until(`button ${name}`, async () => {
    const e = await js(FIND, role, name);
    const now = e && JSON.stringify(await js("return document.fonts.status + JSON.stringify(arguments[0].getBoundingClientRect())", e));
    const still = now === last;
    last = now;
    return still && e;
  });
  await wd("POST", `/element/${id(e)}/click`, {}).catch(async (why) => {
    const over = await js("const r = arguments[0].getBoundingClientRect(); return [JSON.stringify(r), document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.outerHTML.slice(0, 300)]", e).catch(String);
    throw new Error(`${name} cannot be pressed: ${why.message} ${over}`);
  });
}
/** Into the field with this label. */
async function type(label, value) {
  const find = `const l = arguments[0]; return [...document.querySelectorAll("input, textarea, [contenteditable=true]")].findLast((e) => e.checkVisibility() && (e.getAttribute("aria-label") === l || [...(e.labels ?? [])].some((x) => x.innerText.split("\\n")[0].trim() === l)))`;
  const e = id(await until(`field ${label}`, () => js(find, label)));
  if ((await js("return arguments[0].isContentEditable", { "element-6066-11e4-a52e-4f735466cecf": e })) === false) await wd("POST", `/element/${e}/clear`, {});
  await wd("POST", `/element/${e}/value`, { text: value });
}
async function shot(name) {
  if (PICTURES) writeFileSync(`${PICTURES}/${name}.png`, Buffer.from(await wd("GET", "/screenshot"), "base64"));
}
/** Also looks for mistakes that an eye would see at once, wide and narrow. */
async function picture(name) {
  for (const width of [1280, 390]) {
    await wd("POST", "/window/rect", { width, height: 860 });
    await until(`${width} wide`, () => js("return Math.abs(innerWidth - arguments[0]) < 3", width));
    await pause(300);
    // Narrow, a mail that is written covers everything else.
    const wrong = await js(`return (${looks})(document.querySelector('[role=dialog]') || (innerWidth < 600 && document.querySelector('[data-slot=work-panel]')) || document.body)`);
    const wide = await js("return document.documentElement.scrollWidth - innerWidth");
    await shot(`${name}-${width}`);
    if (wrong.length || wide > 0) throw new Error(`${name}, ${width} wide: ${wrong.join("; ")} ${wide > 0 ? "it can be moved sideways" : ""}`);
  }
  await wd("POST", "/window/rect", { width: 1280, height: 860 });
  await until("wide again", () => js("return innerWidth > 1200"));
}
async function start(...args) {
  const { sessionId } = await wd("POST", "", { capabilities: { alwaysMatch: { "tauri:options": { application: ENGAGE_APP, args } } } });
  session = "/" + sessionId;
}
async function stop() {
  await wd("DELETE", "", undefined);
  session = "";
}
/** Asks the Rust side as the page does. */
const ask = (command, params) => js("return window.__TAURI_INTERNALS__.invoke(arguments[0], arguments[1]).then((v) => ({ ok: v }), (e) => ({ no: e.code ?? 'denied' }))", command, params ?? {});
const drop = (name, content, on = "main") =>
  js(
    `const t = new DataTransfer(); t.items.add(new File([arguments[1]], arguments[0], { type: "text/plain" }));
     const at = document.querySelector(arguments[2]); for (const k of ["dragenter", "dragover", "drop"]) at.dispatchEvent(new DragEvent(k, { bubbles: true, cancelable: true, dataTransfer: t }));`,
    name, content, on,
  );
/** Real keys, as WebDriver gives them only to the page and not to the menu of the app. */
const press = (key) => execFileSync(XDOTOOL, ["search", "--onlyvisible", "--name", "^Engage$", "windowfocus", "--sync", "key", "--clearmodifiers", `ctrl+${key}`]);
const step = (t) => console.log("ok", t);

let code = 1;
try {
  mkdirSync(`${process.env.HOME}/Downloads`, { recursive: true });
  await until("the driver", () => fetch(`http://127.0.0.1:${port}/status`));
  await start();
  await sees("Sign in to TwoDB");
  await picture("1-sign-in");
  // Never the real server, whatever goes wrong here.
  await type("Server", "http://example.com");
  await click("Use a code instead");
  await sees("must start with https://");
  await type("Server", SERVER);
  await click("Use a code instead");
  const shown = await until("the code", async () => /\b[0-9A-Z]{4}-[0-9A-Z]{4}\b/.exec(await js("return document.body.innerText + [...document.querySelectorAll('input')].map((i) => i.value).join(' ')"))?.[0]);
  await please(`allow ${shown}`);
  await sees("No mail account yet");
  await picture("2-empty");
  step("signed in with a code");

  await click("Add an account");
  await click("Another mail server");
  await type("Address", "u@me.example");
  await type("Your name", "Asha Rao");
  await type("Password", "pw");
  await type("Incoming (IMAP) address", "127.0.0.1");
  await type("Incoming (IMAP) port", IMAP);
  await type("Outgoing (SMTP) address", "127.0.0.1");
  await type("Outgoing (SMTP) port", SMTP);
  await type("User name", "u");
  await click("Add", "[role=dialog] button[type=submit]");
  // The mail comes by itself: the copy on the device tells the screens.
  await sees("Garden plan");
  await sees("Lunch");
  await picture("3-inbox");
  step("an account, and its mail");

  await click("Garden plan", "[data-slot=inbox-row] > button:first-child");
  const frame = await until("the mail", () => js("return document.querySelector('iframe')"));
  same("the frame", await js("return document.querySelector('iframe').getAttribute('sandbox').includes('allow-scripts')"), false);
  await until("the picture inside the mail", () => js("return document.querySelector('iframe').contentDocument.querySelector('img').naturalWidth === 8"));
  same("no script", await js("return String(window.hacked)"), "undefined");
  await picture("4-mail");
  // A link opens in the browser of the system. It never takes the place of the page or of the mail.
  const before = await js("return location.href");
  await js("arguments[0].contentDocument.querySelector('a').removeAttribute('target'); arguments[0].contentDocument.querySelector('a').click()", frame);
  await pause(1000);
  same("the page after a link", await js("return location.href"), before);
  await sees("Garden plan");
  await click("seeds.txt");
  await sees("is in your downloads");
  step("a mail with a picture and a file");

  // Files that are dropped begin a mail.
  await drop("notes.txt", "dropped here");
  await sees("notes.txt");
  await type("To", "bruno@else.example,");
  await type("Subject", "Notes");
  await type("Text", "See the file");
  await drop("second.txt", "a second one");
  await sees("second.txt");
  // On the mail itself, which is inside of the place where a new one would begin.
  await drop("third.txt", "a third one", "[data-slot=work-panel] [data-slot=drop-zone]");
  await sees("third.txt");
  same("once", await js("return document.querySelectorAll('[aria-label=\"Remove third.txt\"]').length"), 1);
  same("one mail", await js("return document.querySelectorAll('[aria-label=Subject]').length"), 1);
  await until("the files are there", () => js("return !document.querySelector('[role=progressbar]')"));
  await picture("5-writing");
  await until("no message over the button", () => js("return !document.querySelector('[data-slot=toaster] [role=status]')"));
  await click("Send", "[data-slot=work-panel] [role=toolbar] button:not([aria-label])");
  await until("the mail at the other server", async () => {
    const all = JSON.parse(await please("sent"));
    return all.some((m) => m.includes("Subject: Notes") && m.includes("notes.txt") && m.includes("second.txt") && m.includes(Buffer.from("dropped here").toString("base64")));
  });
  step("dropped files, and sending");

  // A second start, as the system does for a link, only tells the first one.
  spawn(ENGAGE_APP, ["mailto:carla@else.example?subject=From%20a%20link&body=Hi"], { stdio: "ignore" });
  await until("the mail of the link", () => js("return [...document.querySelectorAll('[aria-label=Subject]')].some((e) => e.value === 'From a link')"));
  step("a link of another program");

  // The same if the link has to start the app first.
  await click("Close");
  await stop();
  await start("mailto:dora@else.example?subject=It%20was%20closed");
  await until("the mail of the link", () => js("return [...document.querySelectorAll('[aria-label=Subject]')].some((e) => e.value === 'It was closed')"));
  step("started by a link");

  // Without the network it still opens, and says so.
  await click("Close");
  await sees("Garden plan");
  await please("network off");
  await click("Look for new mail");
  await sees("needs the server");
  await sees("Offline");
  await stop();
  await start();
  await sees("Offline");
  await sees("Garden plan");
  await picture("6-offline");
  await please("network on");
  await until("online", async () => !(await text()).includes("Offline"));
  step("without a network");

  if (XDOTOOL) {
    // The menu, and quitting before anything was saved.
    press("2");
    await until("the calendar", async () => (await js("return location.pathname")).startsWith("/calendar"));
    press("1");
    await sees("Garden plan");
    press("n");
    await type("Subject", "Written at the last moment");
    // The window may be gone before the key is up again.
    try {
      press("q");
    } catch {}
    await until("the end of the app", () => js("return 1").then(() => false, () => true));
    await stop().catch(() => (session = ""));
    await start();
    await click("Drafts");
    await sees("Written at the last moment");
    step("the menu, and quitting");
  }

  // What the page may do.
  await js("window.violations = []; addEventListener('securitypolicyviolation', (e) => window.violations.push(e.blockedURI))");
  same("other servers", await js("return fetch('https://example.com').then(() => 'reached', () => 'blocked')"), "blocked");
  same("our server", await js("return fetch(arguments[0]).then(() => 'reached', () => 'blocked')", SERVER), "blocked");
  // By the rules of the page, and not only because the other side does not answer such a page.
  same("both were stopped here", (await js("return window.violations")).map((v) => new URL(v).origin), ["https://example.com", new URL(SERVER).origin]);
  // Nothing takes the place of the page, whoever tries it.
  const here = await js("return location.href");
  await js("location.href = arguments[0]", SERVER);
  await pause(1500);
  same("the page after going away", await js("return location.href"), here);
  same("a command of a library", await ask("plugin:opener|open_url", { url: "https://example.com" }), { no: "denied" });
  for (const address of ["file:///etc/passwd", "javascript:alert(1)", "twodb-engage://signed-in"]) same(address, await ask("open_page", { address }), { no: "address.invalid" });
  const [home] = (await ask("homes")).ok;
  for (const method of ["kernel.account.devices", "tacktick.start", "kernel.admin.users"]) same(method, await ask("call", { home: home.id, method, params: {}, spaces: [] }), { no: "method.not_here" });
  step("limits of the page");

  await please("network off");
  await sees("Offline");
  await click("Workspaces and sync");
  await sees("Synced");
  await picture("7-account");
  await click("Close", "[role=dialog] button");
  await please("network on");
  await click("Workspaces and sync");
  await click("Sync now");
  await click("Sign out of");
  await click("Sign out", "[role=dialog] button[type=submit]");
  await sees("Sign in to TwoDB");
  await picture("8-signed-out");
  step("signed out");
  await stop();
  code = 0;
} catch (e) {
  console.log(String(e?.stack ?? e));
  await shot("problem").catch(() => {});
  if (session) await stop().catch(() => {});
} finally {
  driver.kill();
  process.exit(code);
}
