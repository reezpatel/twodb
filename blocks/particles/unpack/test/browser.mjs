import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const origin = process.env.BLOCKS_DOCS_URL ?? "http://127.0.0.1:5174";
const profile = await mkdtemp(join(tmpdir(), "unpack-particle-"));
const chrome = spawn(process.env.CHROMIUM ?? "chromium", ["--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
let socket;
try {
  const address = await new Promise((resolve, reject) => {
    let log = ""; const timeout = setTimeout(() => reject(new Error(log)), 15_000);
    chrome.stderr.on("data", (chunk) => { log += chunk; const found = log.match(/DevTools listening on (ws:\/\/\S+)/); if (found) { clearTimeout(timeout); resolve(found[1]); } });
    chrome.once("error", reject);
  });
  socket = new WebSocket(address);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let id = 0; const pending = new Map();
  socket.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(m.error) : p.resolve(m.result); } };
  const call = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const n = ++id; pending.set(n, { resolve, reject }); socket.send(JSON.stringify({ id: n, method, params, ...(sessionId && { sessionId }) })); });
  const { targetId } = await call("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true });
  const evaluate = async (expression) => { const r = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; };
  const visit = async (path, text, width = 1440) => {
    await call("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 500 }, sessionId);
    await call("Page.navigate", { url: `${origin}/particle.html?id=unpack#${path}` }, sessionId);
    let found = false;
    for (let n = 0; n < 120; n++) { if (await evaluate(`document.body.innerText.includes(${JSON.stringify(text)})`)) { found = true; break; } await new Promise((r) => setTimeout(r, 75)); }
    if (!found) throw new Error(`${path}: missing ${JSON.stringify(text)}\n${await evaluate("document.body.innerText.slice(0,1600)")}`);
  };
  await visit("/unpack", "Units in stock");
  await visit("/unpack/items", "10 kΩ resistors");
  await visit("/unpack/items/resistors/edit", "Sourcing & links", 390);
  await visit("/unpack/places", "Main parts rack", 390);
  assert.equal(await evaluate("!!document.querySelector('[data-slot=\"card-hatch\"]')"), true);
  assert.equal(await evaluate("!!document.querySelector('[data-slot=\"rack-preview\"]')"), true);
  assert.equal(await evaluate("!!document.querySelector('[aria-label=\"Filter places\"]')"), false);
  await visit("/unpack/places/new?parent=workshop&kind=rack", "Add rack", 390);
  assert.equal(await evaluate("!!document.querySelector('[data-slot=\"rack-builder\"]')"), true);
  await visit("/unpack/labels/print", "Physical-size preview");
  await visit("/unpack?dialog=scan-putaway", "Put into Shelf A", 390);
  await visit("/unpack/settings?state=errors", "Invalid quantity");
  assert.equal(await evaluate("document.body.innerText.includes('could not compile')"), false);
  console.log("Unpack particle: dashboard, editor, places, print, scanner and CSV errors render at desktop/phone widths.");
} finally {
  socket?.close(); chrome.kill(); await new Promise((r) => setTimeout(r, 100)); await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
}
