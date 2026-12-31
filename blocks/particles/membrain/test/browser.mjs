/** Opens every screen of the Membrain particle, wide and as on a phone, and exercises core flows.
 *  Needs the docs (`pnpm blocks`). `SHOTS=<folder>` also saves screenshots. `node blocks/particles/membrain/test/browser.mjs` */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const origin = process.env.BLOCKS_DOCS_URL ?? "http://127.0.0.1:5174";
const shots = process.env.SHOTS;
if (shots) await mkdir(shots, { recursive: true });
const profile = await mkdtemp(join(tmpdir(), "membrain-particle-"));
const chrome = spawn(
  process.env.CHROMIUM ?? "chromium",
  ["--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"],
  { stdio: ["ignore", "ignore", "pipe"] },
);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  const address = await new Promise((resolve, reject) => {
    let text = "";
    chrome.stderr.on("data", (d) => {
      text += d;
      const m = text.match(/listening on (ws:\S+)/);
      if (m) resolve(m[1]);
    });
    chrome.once("exit", () => reject(new Error(text)));
  });
  const socket = new WebSocket(address);
  await new Promise((r) => (socket.onopen = r));
  let last = 0;
  const pending = new Map();
  const errors = [];
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
    } else if (m.method === "Runtime.exceptionThrown") {
      errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    } else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") {
      errors.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
    }
  };
  let sessionId;
  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++last;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  const { targetId } = await call("Target.createTarget", { url: "about:blank" });
  ({ sessionId } = await call("Target.attachToTarget", { targetId, flatten: true }));
  await call("Page.enable");
  await call("Runtime.enable");

  const run = async (expression) => {
    const r = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description);
    return r.result.value;
  };
  const until = async (expression, what) => {
    for (let i = 0; i < 100; i++) {
      if (await run(`!!(${expression})`)) return;
      await wait(60);
    }
    throw new Error(`${what}: ${await run("document.body.innerText.slice(0, 900)")}`);
  };
  const size = (width, height, mobile) => call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
  const fresh = async (path) => {
    await call("Page.navigate", { url: "about:blank" });
    await call("Page.navigate", { url: `${origin}/particle.html?id=membrain#${path}` });
    await until(`document.querySelector("[data-slot=app-shell]")`, `opens ${path}`);
    await wait(120);
  };
  const go = async (path) => {
    await run(`location.hash = ${JSON.stringify(path)}`);
    await wait(240);
  };
  const has = (text) => `document.body.innerText.includes(${JSON.stringify(text)})`;
  const click = (label) =>
    run(`(() => { const all = [...document.querySelectorAll("button,a,[role=menuitem]")].filter((e) => e.getClientRects().length && !e.closest("[inert]")); const e = all.find((e) => e.getAttribute("aria-label") === ${JSON.stringify(label)} || e.textContent.trim() === ${JSON.stringify(label)}); if (!e) throw new Error("Missing: " + ${JSON.stringify(label)}); e.click(); })()`);
  const type = async (field, text) => {
    await run(`document.querySelector('[aria-label="${field}"]').focus()`);
    await call("Input.insertText", { text });
  };
  const press = async (key, code = key, keyCode = 13) => {
    for (const t of ["keyDown", "keyUp"]) {
      await call("Input.dispatchKeyEvent", { type: t, key, code, windowsVirtualKeyCode: keyCode, ...(t === "keyDown" && key === "Enter" && { text: "\r" }) });
    }
    await wait(150);
  };
  const shot = async (name) => {
    if (shots) await writeFile(join(shots, `${name}.png`), Buffer.from((await call("Page.captureScreenshot", { format: "png" })).data, "base64"));
  };

  await size(1440, 900, false);
  await fresh("/membrain");
  const screens = await run(`import("/@fs${process.cwd().replace(/\/blocks$/, "")}/blocks/particles/membrain/index.tsx").then((m) => m.membrain.screens)`);
  assert.equal(new Set(screens.map((s) => s.path)).size, screens.length, "each screen has a unique address");

  for (const [name, width, height] of [
    ["wide", 1440, 900],
    ["phone", 390, 844],
  ]) {
    await size(width, height, name === "phone");
    let i = 0;
    for (const { path, label } of screens) {
      await fresh(path);
      const wide = await run("document.documentElement.scrollWidth - innerWidth");
      assert.ok(wide <= 0, `${name}: ${label} (${path}) overflows by ${wide}px`);
      const mono = await run(
        `[...document.querySelectorAll("body *")].filter((e) => !e.closest("code, pre, [data-slot=diff-view]") && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && getComputedStyle(e).fontFamily.includes("Mono")).map((e) => e.textContent.slice(0, 40))`,
      );
      assert.deepEqual(mono, [], `${name}: ${label} (${path}) uses mono outside code/pre`);
      await shot(`${name}-${String(++i).padStart(2, "0")}-${label.replace(/\W+/g, "-")}`);
      assert.deepEqual(errors, [], `${name}: ${label} (${path})`);
    }
  }

  // Interactive flows on wide viewport.
  await size(1440, 900, false);
  await fresh("/membrain");
  await type("Message to Nora", "Check release status");
  await press("Enter");
  await until(has("Check release status"), "sends message to Nora");
  await until(has("mock preview"), "receives mock reply from Nora");

  // Open Glance surface beside Nora via bubble button.
  await click("Sprint triage");
  await until(has("Release 2.1 tickets"), "opens Glance surface in push drawer beside Nora");

  // Navigate to Niris and answer a waiting Niri.
  await go("/membrain/niris/release-triage");
  await until(has("Include fix in v2.1 now"), "shows Niri question card");
  await click("Include fix in v2.1 now");
  await click("Answer");
  await until(has("Answered: include"), "answers Niri question");

  // Navigate to Glance surface and toggle checklist item.
  await go("/membrain/glance/sprint-triage");
  await click("Launch checklist (2/4)");
  await until(has("Cut checklist"), "switches surface tab");

  // Navigate to Settings and open Model picker.
  await go("/membrain/settings/nora");
  await until(has("Default model and thinking effort"), "opens Nora settings");

  assert.deepEqual(errors, []);
  console.log(`${screens.length} screens verified wide + phone, and interactive flows passed.`);
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  chrome.kill();
  await wait(200);
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
