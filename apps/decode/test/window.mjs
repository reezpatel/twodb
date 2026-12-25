// Drives the real app through WebDriver. Started by plugins/decode/client/tests/app.rs, which has the server and the workers.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { looks } from "../../../crates/twodb-server/tests/browser.mjs";

const { DECODE_APP, TAURI_DRIVER, WEBKIT_DRIVER, SERVER, PICTURES, HOME } = process.env;
const port = 4400 + (process.pid % 500);
const driver = spawn(TAURI_DRIVER, ["--port", String(port), "--native-port", String(port + 500), ...(WEBKIT_DRIVER ? ["--native-driver", WEBKIT_DRIVER] : [])], { stdio: ["ignore", "inherit", "inherit"] });
const replies = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
/** Something that only the test around this can do. */
const please = async (what) => (console.log("do " + what), await replies.next());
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
  await wd("POST", `/element/${Object.values(e)[0]}/click`, {});
}
async function type(selector, value) {
  const e = Object.values(await until(selector, () => js("return document.querySelector(arguments[0])", selector)))[0];
  await wd("POST", `/element/${e}/clear`, {});
  await wd("POST", `/element/${e}/value`, { text: value });
}
/** Also looks for mistakes that an eye would see at once, wide and as narrow as a phone. */
async function picture(name) {
  for (const width of [1280, 390]) {
    await wd("POST", "/window/rect", { width, height: 860 });
    await until(`${width} wide`, () => js("return Math.abs(innerWidth - arguments[0]) < 3", width));
    await pause(300);
    const wrong = await js(`return (${looks})(document.querySelector('[role=dialog]') ?? document.body)`);
    const wide = await js("return document.documentElement.scrollWidth - innerWidth");
    if (wrong.length || wide > 0) throw new Error(`${name}, ${width} wide: ${wrong.join("; ")} ${wide > 0 ? "it can be moved sideways" : ""}`);
    if (PICTURES) writeFileSync(`${PICTURES}/${name}-${width}.png`, Buffer.from(await wd("GET", "/screenshot"), "base64"));
  }
  await wd("POST", "/window/rect", { width: 1280, height: 860 });
  await until("wide again", () => js("return innerWidth > 1200"));
}
async function shot(name) {
  if (PICTURES) writeFileSync(`${PICTURES}/${name}.png`, Buffer.from(await wd("GET", "/screenshot"), "base64"));
}
async function start() {
  const { sessionId } = await wd("POST", "", { capabilities: { alwaysMatch: { "tauri:options": { application: DECODE_APP } } } });
  session = "/" + sessionId;
}
async function stop() {
  await wd("DELETE", "", undefined);
  session = "";
}
const step = (t) => console.log("ok", t);

let code = 1;
try {
  await until("the driver", () => fetch(`http://127.0.0.1:${port}/status`));
  await start();
  await sees("Sign in to TwoDB");
  await picture("1-sign-in");
  // Never the real server, whatever goes wrong here.
  await type("input", SERVER);
  // Without TwoDB, the worker of this machine is there.
  await click("Only use this machine");
  await sees("New session");
  await click("Settings");
  await sees("This machine");
  await click("This machine");
  await sees("It is not signed in to TwoDB");
  await picture("2-alone");
  step("alone");

  await click("Settings");
  await click("Account");
  await click("Sign in");
  await type("input", "http://example.com");
  await click("Use a code instead");
  await sees("must start with https://");
  await type("input", SERVER);
  await click("Use a code instead");
  const shown = await until("the code", async () => /\b[0-9A-Z]{4}-[0-9A-Z]{4}\b/.exec(await js("return document.body.innerText + [...document.querySelectorAll('input')].map((i) => i.value).join(' ')"))?.[0]);
  await please(`allow ${shown}`);
  // Two workers now: that of this machine, and one elsewhere.
  await click("Settings");
  await click("Account");
  await sees("as Asha");
  await click("Settings");
  await click("Workers");
  await until("two workers", () => js("return document.querySelectorAll('[aria-label=Connected]').length === 2"));
  await picture("3-workers");
  step("signed in, two workers");

  // The editor of each, at an address of its own. The page in it can neither look out nor ask the app for anything.
  const page = await js("return location.origin");
  for (const way of [["here", "{ folder: arguments[0] }"], ["elsewhere", null]]) {
    let params = { folder: HOME + "/project" };
    if (way[1] === null) {
      const home = (await js("return window.__TAURI_INTERNALS__.invoke('homes', { start: false })"))[0].id;
      const rows = await js("return window.__TAURI_INTERNALS__.invoke('call', { home: arguments[0], method: 'decode.start', params: {}, spaces: [] })", home);
      params = { home, worker: rows.workers[0].id, folder: HOME + "/project" };
    }
    const address = await js("return window.__TAURI_INTERNALS__.invoke('editor', arguments[0]).catch((e) => 'error ' + JSON.stringify(e))", params);
    if (!/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{64}\/\?folder=/.test(address)) throw new Error("no address: " + address);
    await js("const f = document.createElement('iframe'); f.id = 'e'; f.src = arguments[0]; document.body.append(f)", address);
    const frame = Object.values(await until("the frame", () => js("return document.getElementById('e')")))[0];
    await wd("POST", "/frame", { id: { "element-6066-11e4-a52e-4f735466cecf": frame } });
    await sees("over a socket");
    await sees("cookies: folder:" + HOME + "/project");
    const out = await js("let doc = 'reached'; try { parent.document.title } catch { doc = 'stranger' } return [doc, typeof window.__TAURI_INTERNALS__?.invoke]");
    const asked = await js("return Promise.race([window.__TAURI_INTERNALS__?.invoke?.('homes', { start: false }).then(() => 'allowed', () => 'denied') ?? 'nothing to ask', new Promise((ok) => setTimeout(() => ok('no answer'), 2000))])").catch(() => "denied");
    await wd("POST", "/frame", { id: null });
    await js("document.getElementById('e').remove()");
    if (out[0] !== "stranger" || asked === "allowed" || address.startsWith(page)) throw new Error(`the editor can do too much: ${out} ${asked}`);
    step(`the editor ${way[0]}: ${out} ${asked}`);
  }

  await click("Settings");
  await click("This machine");
  await click("Sign in to");
  await sees("It is signed in to");
  // In the list of the hub too, but only once here.
  await click("Settings");
  await click("Workers");
  await pause(2000);
  await until("still two", () => js("return document.querySelectorAll('[aria-label=Connected]').length === 2"));
  step("the worker of this machine is signed in");

  await click("Settings");
  await click("Prompts");
  await please("prompt from-elsewhere");
  await sees("from-elsewhere");
  await picture("4-prompts");
  step("a change from elsewhere comes by itself");

  // Everything is there again after a restart, and the connection comes back.
  await stop();
  await please("worker off");
  await start();
  await click("Settings");
  await click("Prompts");
  await sees("from-elsewhere");
  await click("Settings");
  await click("Workers");
  await until("one is away", () => js("return document.querySelectorAll('[aria-label=Connected]').length === 1"));
  await please("worker on");
  await until("both", () => js("return document.querySelectorAll('[aria-label=Connected]').length === 2"));
  step("started again");

  const csp = await js("const s = []; addEventListener('securitypolicyviolation', (e) => s.push(e.blockedURI)); return fetch('https://example.com').then(() => 'reached', () => 'blocked')");
  if (csp !== "blocked") throw new Error("the page can reach other servers");
  // The page can ask only what it needs.
  const denied = await js("return window.__TAURI_INTERNALS__.invoke('plugin:opener|open_url', { url: 'https://example.com' }).then(() => 'allowed', () => 'denied')");
  const file = await js("return window.__TAURI_INTERNALS__.invoke('open_page', { address: 'file:///etc/passwd' }).then(() => 'allowed', (e) => e.code)");
  if (denied !== "denied" || file !== "address.invalid") throw new Error(`the page can do too much: ${denied} ${file}`);
  step("limits of the page");

  await click("Settings");
  await click("Account");
  await click("Sign out of");
  await click("Sign out", "[role=dialog] button");
  await until("signed out", async () => /Not signed in|Sign in to TwoDB|New session/.test(await text()));
  await picture("5-signed-out");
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
