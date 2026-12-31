/** Opens every screen of the Cord particle, wide and as on a phone, and uses the main ones.
 *  Needs the docs (`pnpm blocks`). `SHOTS=<folder>` also saves pictures. `node blocks/particles/cord/test/browser.mjs` */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const origin = process.env.BLOCKS_DOCS_URL ?? "http://127.0.0.1:5174";
const shots = process.env.SHOTS;
if (shots) await mkdir(shots, { recursive: true });
const profile = await mkdtemp(join(tmpdir(), "cord-particle-"));
const chrome = spawn(process.env.CHROMIUM ?? "chromium", ["--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const address = await new Promise((resolve, reject) => {
    let text = "";
    chrome.stderr.on("data", (d) => { text += d; const m = text.match(/listening on (ws:\S+)/); if (m) resolve(m[1]); });
    chrome.once("exit", () => reject(new Error(text)));
  });
  const socket = new WebSocket(address);
  await new Promise((r) => (socket.onopen = r));
  let last = 0;
  const pending = new Map();
  const errors = [];
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
    else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
  };
  let sessionId;
  const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++last; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params, sessionId })); });
  const { targetId } = await call("Target.createTarget", { url: "about:blank" });
  ({ sessionId } = await call("Target.attachToTarget", { targetId, flatten: true }));
  await call("Page.enable");
  await call("Runtime.enable");
  const run = async (expression) => {
    const r = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description);
    return r.result.value;
  };
  const until = async (expression, what) => { for (let i = 0; i < 100; i++) { if (await run(`!!(${expression})`)) return; await wait(60); } throw new Error(`${what}: ${await run("document.body.innerText.slice(0, 900)")}`); };
  const size = (width, height, mobile) => call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
  const fresh = async (path) => { await call("Page.navigate", { url: "about:blank" }); await call("Page.navigate", { url: `${origin}/particle.html?id=cord#${path}` }); await until(`document.querySelector("[data-slot=panes]")`, `opens ${path}`); await wait(120); };
  const go = async (path) => { await run(`location.hash = ${JSON.stringify(path)}`); await wait(260); };
  const has = (text) => `document.body.innerText.includes(${JSON.stringify(text)})`;
  const click = (label) => run(`(() => { const all = [...document.querySelectorAll("button,a,[role=menuitem]")].filter((e) => e.getClientRects().length && !e.closest("[inert]")); const e = all.find((e) => e.getAttribute("aria-label") === ${JSON.stringify(label)} || e.textContent.trim() === ${JSON.stringify(label)}); if (!e) throw new Error("There is no " + ${JSON.stringify(label)}); e.click(); })()`);
  const type = async (field, text) => { await run(`document.querySelector('[aria-label="${field}"]').focus()`); await call("Input.insertText", { text }); };
  const press = async (key, code = key, keyCode = 13) => { for (const t of ["keyDown", "keyUp"]) await call("Input.dispatchKeyEvent", { type: t, key, code, windowsVirtualKeyCode: keyCode, ...(t === "keyDown" && key === "Enter" && { text: "\r" }) }); await wait(150); };
  const shot = async (name) => { if (shots) await writeFile(join(shots, `${name}.png`), Buffer.from((await call("Page.captureScreenshot", { format: "png" })).data, "base64")); };

  await size(1440, 900, false);
  await fresh("/cord");
  const screens = await run(`import("/@fs${process.cwd().replace(/\/blocks$/, "")}/blocks/particles/cord/index.tsx").then((m) => m.cord.screens)`);
  assert.equal(new Set(screens.map((s) => s.path)).size, screens.length, "each screen has its own address");
  for (const [name, width, height] of [["wide", 1440, 900], ["phone", 390, 844]]) {
    await size(width, height, name === "phone");
    let i = 0;
    for (const { path, label } of screens) {
      // A fresh page each time: what one screen changes is not in the next one.
      await fresh(path);
      const wide = await run("document.documentElement.scrollWidth - innerWidth");
      assert.ok(wide <= 0, `${name}: ${label} is ${wide}px too wide`);
      const mono = await run(`[...document.querySelectorAll("body *")].filter((e) => !e.closest("code, pre") && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && getComputedStyle(e).fontFamily.includes("Mono")).map((e) => e.textContent.slice(0, 40))`);
      assert.deepEqual(mono, [], `${name}: ${label} has the font of code for other text`);
      await shot(`${name}-${String(++i).padStart(2, "0")}-${label.replace(/\W+/g, "-")}`);
      assert.deepEqual(errors, [], `${name}: ${label}`);
    }
  }

  await size(1440, 900, false);
  await fresh("/cord/chat/sofia");
  await type("Write a message", "Hello from the test");
  await press("Enter");
  await until(`[...document.querySelectorAll("[role=log] article")].at(-1).textContent.includes("Hello from the test")`, "sends");
  await until(`[...document.querySelectorAll("[role=log] article")].at(-1).querySelector("[data-state=arrived]")`, "arrives");
  await press("ArrowUp", "ArrowUp", 38);
  await until(has("Changing your message"), "the last one can be changed");
  await call("Input.insertText", { text: " again" });
  await press("Enter");
  await until(has("edited"), "is changed");
  await go("/cord/chat/launch/thread/l5");
  await type("Reply in this thread", "In the thread");
  await run(`document.querySelector("#also").click()`);
  await press("Enter");
  await until(`${has("5 replies")} && ${has("In a thread")}`, "a reply is in the thread and in the chat");
  await go("/cord/chat/launch");
  await type("Write a message", "@Leo");
  await until(`document.querySelector("[role=option]")?.textContent.includes("Leo Santos")`, "offers people");
  await press("Enter");
  await until(`document.querySelector('[aria-label="Write a message"]').value === "@Leo Santos "`, "takes a person");
  await run(`document.querySelector('[data-key=l7]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }))`);
  await until(`[...document.querySelectorAll("[role=menuitem]")].some((e) => e.textContent.includes("Pin for everybody"))`, "opens the menu of a message");
  await click("Select");
  await until(has("1 selected"), "selects");
  await run(`document.querySelector("[data-key=l8]").click()`);
  await until(has("2 selected"), "selects another one");
  await click("Select nothing");
  await run(`document.querySelector('[data-key=l8] [data-slot=chat-reply-reference]').click()`);
  await until(`document.querySelector("[data-key=l7]").className.includes("bg-ion-deep/15")`, "goes to what was quoted");
  await go("/cord?dialog=new-group");
  await run(`document.querySelector("#new-name").focus()`);
  await call("Input.insertText", { text: "Test group" });
  await wait(100);
  await click("Create");
  await until(`location.hash.startsWith("#/cord/chat/new-") && ${has("You made this group")}`, "makes a group");
  await go("/cord/chat/launch?dialog=delete-message&message=l9");
  await click("Delete for everybody");
  await until(`!location.hash.includes("dialog") && document.querySelectorAll('[data-slot=chat-message-bubble][data-tone=deleted]').length === 2`, "deletes a message");
  await go("/cord/chat/sofia?call=in&video=1");
  await click("Answer with the camera");
  await until(has("4:1"), "the call goes on");
  await click("End the call");
  await until(has("The call is over"), "the call ends");
  await click("Close");
  await until(`!document.querySelector("[data-slot=call-window]")`, "the window closes");
  await click("Threads");
  await until(`location.hash === "#/cord/threads"`, "goes to the threads");
  assert.deepEqual(errors, []);
  console.log(`${screens.length} screens, wide and on a phone, and the main actions work.`);
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  chrome.kill();
  await wait(200);
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
