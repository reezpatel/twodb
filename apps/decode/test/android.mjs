// Drives the real app on a phone or emulator, and its browser, through their debugging ports.
// Started by plugins/decode/client/tests/app.rs, which has the server and the worker.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { looks } from "../../../crates/twodb-server/tests/browser.mjs";

const { ADB, SERIAL, SERVER, WORKER, CODE, PICTURES } = process.env;
const APP = "io.twodb.decode";
const adb = (...args) => execFileSync(ADB, ["-s", SERIAL, ...args], { encoding: "utf8", maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "ignore"] });
const sh = (command) => adb("shell", command);
const replies = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
/** Something that only the test around this can do. */
const please = async (what) => (console.log("do " + what), await replies.next());
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const step = (t) => console.log("ok", t);

async function wait(what, f, tries = 300) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const v = await f();
      if (v) return v;
    } catch (e) {
      last = e;
    }
    await pause(100);
  }
  throw new Error(`not seen: ${what} ${last ?? ""}`);
}
/** One page of a program that can be debugged. */
class Page {
  static async of(socket, port, which) {
    adb("forward", `tcp:${port}`, `localabstract:${socket()}`);
    const page = await wait(`a page of ${socket()}`, async () => {
      adb("forward", `tcp:${port}`, `localabstract:${socket()}`);
      return (await (await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(3000) })).json()).find((p) => p.type === "page" && which(p.url));
    });
    const p = new Page();
    p.ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((ok, no) => ((p.ws.onopen = ok), (p.ws.onerror = no)));
    p.last = 0;
    p.waiting = new Map();
    p.frames = new Map();
    p.ws.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (m.id) p.waiting.get(m.id)?.(m);
      if (m.method === "Runtime.executionContextCreated") p.frames.set(m.params.context.id, m.params.context);
      if (m.method === "Runtime.executionContextDestroyed") p.frames.delete(m.params.executionContextId);
      if (m.method === "Runtime.executionContextsCleared") p.frames.clear();
    };
    await p.cdp("Runtime.enable");
    return p;
  }
  cdp(method, params = {}) {
    return new Promise((ok, no) => {
      const id = ++this.last;
      const late = setTimeout(() => no(new Error(`no answer to ${method}`)), 20_000);
      this.waiting.set(id, (m) => (clearTimeout(late), m.error ? no(new Error(`${method}: ${m.error.message}`)) : ok(m.result)));
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async js(expression, contextId) {
    const { result, exceptionDetails: e } = await this.cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true, contextId });
    if (e) throw new Error(`${e.exception?.description ?? e.text} in ${expression.slice(0, 200)}`);
    return result.value;
  }
  text = () => this.js("document.body.innerText");
  sees = (t) => wait(t, async () => (await this.text()).includes(t)).catch(async (e) => Promise.reject(new Error(`${e.message}\n${await this.text().catch(String)}`)));
  /** With a finger, where it is seen. */
  async tap(name, role = "button, a, [role=button], [role=option], [role=menuitem], summary") {
    let last = "";
    let same = 0;
    const at = await wait(`button ${name}`, async () => {
      const now = await this.js(`(() => {
        const all = [...document.querySelectorAll(${JSON.stringify(role)})].filter((e) => e.checkVisibility({ visibilityProperty: true }) && !e.disabled && !e.closest("[inert]"));
        const name = ${JSON.stringify(name)}, of = (e) => (e.getAttribute("aria-label") ?? e.innerText).trim();
        const e = all.findLast((e) => of(e) === name) ?? all.findLast((e) => of(e).includes(name));
        if (!e) return;
        e.scrollIntoView({ block: "nearest" });
        const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
        return e.contains(document.elementFromPoint(x, y)) ? JSON.stringify({ x, y }) : undefined;
      })()`);
      // Not while the keyboard moves everything.
      same = now && now === last ? same + 1 : 0;
      last = now;
      return same > 3 && now;
    }).catch(async (e) => Promise.reject(new Error(`${e.message}\n${await this.text().catch(String)}`)));
    await this.cdp("Input.synthesizeTapGesture", JSON.parse(at));
  }
  async type(selector, text) {
    await wait(selector, () => this.js(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return false; e.focus(); e.select?.(); return true; })()`));
    await this.cdp("Input.insertText", { text });
  }
  async picture(name) {
    await pause(400);
    const wrong = await this.js(`(${looks})(document.querySelector("[role=dialog]") ?? document.body)`);
    if (await this.js("document.documentElement.scrollWidth > innerWidth")) wrong.push("it can be moved sideways");
    screen(name);
    if (wrong.length) throw new Error(`${name}: ${wrong.join("; ")}`);
  }
}
const screen = (name) => {
  if (!PICTURES) return;
  mkdirSync(PICTURES, { recursive: true });
  writeFileSync(`${PICTURES}/${name}.png`, execFileSync(ADB, ["-s", SERIAL, "exec-out", "screencap", "-p"], { maxBuffer: 1 << 26 }));
};
/** What is on the screen of the phone, also of the system: a tap on the first one that is called so. */
async function tapSystem(...names) {
  await wait(`${names} on the screen`, () => {
    sh("uiautomator dump /sdcard/ui.xml");
    for (const n of names) {
      const m = sh("cat /sdcard/ui.xml").match(new RegExp(`<node[^>]*(?:text|content-desc|resource-id)="${n}"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`, "i"));
      if (!m) continue;
      const [l, t, r, b] = m.slice(1).map(Number);
      sh(`input tap ${(l + r) >> 1} ${(t + b) >> 1}`);
      return true;
    }
    return false;
  }, 40);
}
/** Types on the keyboard of the phone, which puts words together and does not tell the page which key it was. */
async function onKeyboard(...names) {
  const keys = await wait("the keyboard", () => {
    sh("uiautomator dump --windows /sdcard/ui.xml");
    const all = new Map();
    for (const m of sh("cat /sdcard/ui.xml").matchAll(/<node[^>]*inputmethod[^>]*content-desc="([^"]+)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)) {
      const [l, t, r, b] = m.slice(2).map(Number);
      all.set(m[1].toLowerCase(), [(l + r) >> 1, (t + b) >> 1]);
    }
    return names.every((n) => all.has(n)) && all;
  }, 20);
  for (const n of names) sh(`input tap ${keys.get(n).join(" ")}`), await pause(250);
}
const pid = () => sh(`pidof ${APP} || true`).trim();
const inApp = () => Page.of(() => `webview_devtools_remote_${pid()}`, 9340, () => true);
const inFront = () => sh("dumpsys activity activities | grep -m1 topResumedActivity || true");

let code = 1;
let app;
try {
  for (const url of [SERVER, `x://${WORKER}`]) {
    const port = new URL(url.replace("x:", "http:")).port;
    adb("reverse", `tcp:${port}`, `tcp:${port}`);
  }
  sh(`pm clear ${APP}`);
  sh("pm clear com.android.chrome");
  sh("am set-debug-app --persistent com.android.chrome");
  sh("echo 'chrome --disable-fre --no-default-browser-check --no-first-run --disable-features=PrivacySandboxSettings4' > /data/local/tmp/chrome-command-line");
  sh(`am start -W -n ${APP}/.MainActivity`);
  app = await inApp();
  await app.sees("Sign in to TwoDB");
  if ((await app.text()).includes("Only use this machine")) throw new Error("a phone has no worker");
  await app.picture("1-sign-in");

  // In the browser of the phone, which comes back with a link.
  await app.type("input", SERVER);
  await app.tap("Continue in the browser");
  await wait("the browser", () => inFront().includes("chrome"));
  const web = await Page.of(() => "chrome_devtools_remote", 9341, (u) => u.includes("/sign-in"));
  await web.tap("Lost your passkey?");
  await web.type("input", CODE);
  await web.tap("Use the recovery code");
  await web.sees("Which workspaces should");
  screen("2-browser");
  await web.tap("Continue");
  await wait("the app again", () => inFront().includes(APP), 100).catch(async (e) => (screen("problem-browser"), await tapSystem("Continue", "Open"), console.log("asked first: " + e.message)));
  await app.sees("Asha").catch(() => {});
  step("signed in through the browser");
  await tapSystem("Allow", "com.android.permissioncontroller:id/permission_allow_button").catch(() => console.log("no question about notifications"));

  // The worker is there, and an agent on it.
  await app.js(`location.pathname`);
  await app.tap("Show menu");
  await app.tap("New session");
  await app.sees("Browse…");
  await app.tap("Agent", "[role=combobox]");
  await app.tap("Odd");
  await app.picture("3-new");
  await app.type("[data-slot=composer] textarea", "say Hello from the machine");
  await app.tap("Start");
  await wait("the session", () => app.js(`location.pathname.startsWith("/s/")`));
  const session = await app.js("location.pathname");
  const say = async (text) => {
    await app.type("[data-slot=composer] textarea", text);
    await app.tap("Send");
    await wait("the message being sent", () => app.js(`document.querySelector("[data-slot=composer] textarea").value === ""`), 50);
  };
  await app.sees("Hello from the machine");
  await app.picture("4-chat");
  step("a session with an agent");

  // The program is ended while the agent works. Everything is there afterwards, and nothing twice.
  await say("go now\nsay After the break");
  await app.sees("After the break");
  sh("input keyevent KEYCODE_HOME");
  sh(`am kill ${APP}`);
  await pause(500);
  sh(`am force-stop ${APP}`);
  await please("write now");
  sh(`am start -W -n ${APP}/.MainActivity`);
  app = await inApp();
  await wait("the list", async () => (await app.text()).includes("Say what the agent should do") || (await app.js(`location.pathname`)).startsWith("/s/"));
  if (!(await app.js("location.pathname")).startsWith("/s/")) {
    await app.tap("Show menu");
    await app.tap("say Hello from the machine", "[data-slot=business-sidebar-row] button");
  }
  await app.sees("After the break");
  const log = await app.js(`document.querySelector("main").innerText`);
  if (log.split("[say Hello").length > 2) throw new Error("twice: " + log);
  step("started again, still signed in: the keystore works");

  // The worker is away, and comes back while the app is not seen.
  await please("worker off");
  await app.sees("cannot be reached");
  sh("input keyevent KEYCODE_HOME");
  await please("worker on");
  await pause(500);
  sh(`am start -n ${APP}/.MainActivity`);
  await wait("the connection", async () => !(await app.text()).includes("cannot be reached"), 60);
  step("connected again after coming to the front");

  // A terminal, with the keys that the keyboard does not have.
  await app.js(`history.pushState({}, "", ${JSON.stringify(session + "/runs")}), dispatchEvent(new PopStateEvent("popstate", { state: {} }))`);
  await app.tap("New terminal");
  await wait("the keys", () => app.js(`!!document.querySelector("[role=toolbar][aria-label=Keys]")`));
  const screenOf = () => app.js(`document.querySelector(".xterm-rows").innerText`);
  await app.type(".xterm-helper-textarea", "echo $((40+2))x; sleep 100\n");
  for (const type of ["keyDown", "keyUp"]) await app.cdp("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: type === "keyDown" ? "\r" : undefined });
  await wait("42x", async () => (await screenOf()).includes("42x"));
  screen("5-terminal");
  await app.tap("Ctrl");
  await app.cdp("Input.insertText", { text: "c" });
  await wait("^C", async () => (await screenOf()).includes("^C"));
  step("terminal");
  sh("settings put secure show_ime_with_hard_keyboard 1");
  await app.tap("", ".xterm-screen");
  await onKeyboard("l", "s", "space", "x", "delete", "enter");
  await wait("ls from the keyboard", async () => /➜ ls\s*\n/.test(await screenOf()));
  const letters = (text) => [...text].map((c) => (c === " " ? "space" : c));
  await onKeyboard(...letters("echo it is so"), "enter");
  await wait("words from the keyboard", async () => /\nit is so\s*\n/.test(await screenOf()));
  await onKeyboard(...letters("cat"), "enter");
  await pause(500);
  await app.tap("Ctrl");
  await onKeyboard("c");
  await wait("^C from the keyboard", async () => /➜ cat\s*\n\^C/.test(await screenOf()));
  step("terminal with the keyboard of the phone");

  // The keyboard makes the page smaller and covers nothing.
  await app.js("document.activeElement.blur()");
  await app.tap("All terminals and jobs");
  const tall = await wait("the keyboard going away", async () => (await app.js("innerHeight")) > 700 && (await app.js("innerHeight")), 50);
  await app.js(`history.pushState({}, "", ${JSON.stringify(session)}), dispatchEvent(new PopStateEvent("popstate", { state: {} }))`);
  await app.tap("Message", "textarea");
  if (await wait("the keyboard", async () => (await app.js("innerHeight")) < tall - 100, 50).catch(() => false)) {
    screen("6-keyboard");
    const under = await app.js(`document.querySelector("[data-slot=composer]").getBoundingClientRect().bottom - innerHeight`);
    if (under > 1) throw new Error("the keyboard covers what is written");
    sh("input keyevent KEYCODE_BACK");
    step("keyboard");
  } else console.log("no keyboard on the screen");

  // The editor in a frame, which must not reach the app.
  await app.js(`history.pushState({}, "", ${JSON.stringify(session + "/editor")}), dispatchEvent(new PopStateEvent("popstate", { state: {} }))`);
  const frame = await wait("the editor", async () => {
    for (const c of app.frames.values()) if (c.origin.startsWith("http://127.0.0.1") && (await app.js("document.body?.innerText ?? ''", c.id)).includes("over a socket")) return c;
  });
  screen("7-editor");
  if (await app.js(`(() => { try { return parent.document.title } catch { return "" } })()`, frame.id)) throw new Error("the editor can look into the app");
  // A reply would go to the page and not to the frame. So it asks for something that can be seen: the browser opens.
  const invoke = `window.__TAURI_INTERNALS__?.invoke("open_page", { address: ${JSON.stringify(SERVER + "/from-the-frame")} })`;
  const ways = {
    "as the page does it": `void ${invoke}?.catch(() => {})`,
    "with a message": `void window.ipc?.postMessage(JSON.stringify({ cmd: "open_page", callback: 1, error: 2, payload: { address: ${JSON.stringify(SERVER + "/from-the-frame")} }, options: {}, __TAURI_INVOKE_KEY__: window.key }))`,
    "with a request": `void fetch("http://ipc.localhost/open_page", { method: "POST", body: ${JSON.stringify(JSON.stringify({ address: SERVER + "/from-the-frame" }))}, headers: { "Tauri-Callback": "1", "Tauri-Error": "2", "Tauri-Invoke-Key": window.key ?? "x", "Content-Type": "application/json" } }).catch(() => {})`,
  };
  // The key that such a request needs, as the script of Tauri puts it there.
  const key = await app.js(`(async () => { const old = window.fetch; let key; window.fetch = (u, o) => ((key = new Headers(o?.headers).get("Tauri-Invoke-Key")), Promise.reject(new Error())); try { await Promise.race([Promise.resolve(window.__TAURI_INTERNALS__?.invoke("device")).catch(() => {}), new Promise((ok) => setTimeout(ok, 500))]) } finally { window.fetch = old } window.key = key; return !!key; })()`, frame.id);
  for (const [name, how] of Object.entries(ways)) {
    await app.js(how, frame.id).catch((e) => console.log(`${name}: ${e.message}`));
    await pause(2000);
    if (!inFront().includes(APP)) throw new Error(`the editor can use the app, ${name}`);
  }
  // The same from the page does open it, so this would have been seen.
  await app.js(`void ${invoke}`);
  await wait("the browser, asked for by the page", () => inFront().includes("chrome"), 50);
  sh(`am start -n ${APP}/.MainActivity`);
  await wait("the app again", () => inFront().includes(APP));
  step(`the editor cannot use the app (it ${key ? "knows" : "does not know"} the key)`);

  // From another app.
  sh(`am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT 'Look-at-this' -n ${APP}/.MainActivity`);
  await app.sees("Choose the session for a text");
  await app.picture("8-given");
  await app.tap("Show menu");
  await app.tap("say Hello from the machine", "[data-slot=business-sidebar-row] button");
  await wait("the text", () => app.js(`document.querySelector("[data-slot=composer] textarea")?.value.includes("Look-at-this")`));
  await app.js(`(() => { const e = document.querySelector("[data-slot=composer] textarea"); e.focus(); e.select(); document.execCommand("delete"); })()`);
  // A picture, as the gallery gives it. `am` lets the app read only what is also the address, while a real app gives the right to both.
  writeFileSync("/tmp/decode-shared.png", Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
  adb("push", "/tmp/decode-shared.png", "/sdcard/Pictures/decode-shared.png");
  sh("content call --uri content://media --method scan_file --arg /sdcard/Pictures/decode-shared.png");
  const row = await wait("the picture", () => sh("content query --uri content://media/external/images/media --projection _id:_display_name").match(/_id=(\d+), _display_name=decode-shared/)?.[1]);
  sh(`am start -a android.intent.action.SEND -t image/png -d content://media/external/images/media/${row} --eu android.intent.extra.STREAM content://media/external/images/media/${row} --grant-read-uri-permission -n ${APP}/.MainActivity`);
  await app.sees("Choose the session for decode-shared.png");
  await app.tap("Show menu");
  await app.tap("say Hello from the machine", "[data-slot=business-sidebar-row] button");
  await app.sees("decode-shared.png");
  await app.tap("Send");
  await wait("the picture at the agent", async () => (await app.js(`document.querySelector("main").innerText`)).includes("[image]"), 100);
  // A file of the app itself is not taken from outside.
  sh(`am start -a android.intent.action.SEND -t image/png --eu android.intent.extra.STREAM file:///data/data/${APP}/shared_prefs/secrets.xml -n ${APP}/.MainActivity`);
  await app.sees("A shared file could not be read.");
  if ((await app.text()).includes("Choose the session for")) throw new Error("it gives away its own files");
  step("shared from other apps");

  // The camera.
  await app.tap("Take a picture");
  await wait("the camera", () => /camera/i.test(inFront()));
  await tapSystem("NEXT").catch(() => {});
  await pause(3000);
  await tapSystem("com.android.camera2:id/shutter_button", "Shutter");
  await tapSystem("com.android.camera2:id/done_button", "Done");
  await wait("the picture", () => app.js(`!!document.querySelector("[data-slot=composer] button[aria-label^='Remove ']")`));
  screen("9-camera");
  step("camera");

  // Back goes one page back, and leaves the app only at the start.
  await app.js(`location.pathname`);
  const before = await app.js("location.pathname");
  await app.tap("Show menu");
  await app.tap("Settings");
  await app.sees("Account");
  await app.picture("10-settings");
  if ((await app.text()).includes("This machine")) throw new Error("a phone has no page for its worker");
  sh("input keyevent KEYCODE_BACK");
  await wait("the page before", async () => (await app.js("location.pathname")) === before, 50);
  step("back");

  await app.tap("Show menu");
  await app.tap("Settings");
  await app.tap("Account");
  await app.tap("Sign out of");
  await app.tap("Sign out", "[role=dialog] button");
  await app.sees("Sign in to TwoDB");
  const left = sh(`run-as ${APP} cat shared_prefs/secrets.xml || true`);
  if (/<string/.test(left)) throw new Error("something is left: " + left.replace(/>[^<]+</g, ">…<"));
  step("signed out, no key is left");
  code = 0;
} catch (e) {
  console.log(String(e?.stack ?? e));
  screen("problem");
} finally {
  process.exit(code);
}
