import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Start first: pnpm --filter @twodb/unpack-app dev --host 127.0.0.1 --port 5182
// This uses the real frontend and its QR generator and packaged ZXing decoder, not a mocked detector.
const origin = process.env.UNPACK_DEV_URL ?? "http://127.0.0.1:5182";
const profile = await mkdtemp(join(tmpdir(), "unpack-scanner-"));
let chrome, socket;
try {
  if (!(await fetch(origin)).ok) throw new Error("The Unpack frontend is not running");
  chrome = spawn(process.env.CHROMIUM ?? "chromium", ["--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const address = await new Promise((resolve, reject) => {
    let log = ""; const timeout = setTimeout(() => reject(new Error(log)), 15_000);
    chrome.stderr.on("data", (chunk) => { log += chunk; const found = log.match(/DevTools listening on (ws:\/\/\S+)/); if (found) { clearTimeout(timeout); resolve(found[1]); } });
    chrome.once("error", reject);
  });
  socket = new WebSocket(address);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject });
  let id = 0; const pending = new Map();
  socket.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(m.error) : p.resolve(m.result) } };
  const call = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const n = ++id; pending.set(n, { resolve, reject }); socket.send(JSON.stringify({ id: n, method, params, ...(sessionId && { sessionId }) })) });
  const { targetId } = await call("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true });
  const evaluate = async (expression) => { const r = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value };
  await call("Page.navigate", { url: origin }, sessionId);
  for (let n = 0; n < 100 && !(await evaluate("document.readyState === 'complete'")); n++) await new Promise((r) => setTimeout(r, 50));
  const result = await evaluate(`(async () => {
    const { qrMatrix } = await import('/@fs${new URL("../src/qr.ts", import.meta.url).pathname}');
    const [{ BarcodeDetector, prepareZXingModule }, wasm] = await Promise.all([import('/@fs${resolve("webapp/unpack-ui/node_modules/barcode-detector/dist/es/ponyfill.js")}'), import('/@fs${resolve("webapp/unpack-ui/node_modules/zxing-wasm/dist/reader/zxing_reader.wasm?url")}')]);
    const matrix = qrMatrix('K7QM2X'), scale = 8, quiet = 4, size = (matrix.length + quiet * 2) * scale;
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
    const context = canvas.getContext('2d'); context.fillStyle = 'white'; context.fillRect(0, 0, size, size); context.fillStyle = 'black';
    matrix.forEach((row, y) => row.forEach((on, x) => { if (on) context.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale) }));
    prepareZXingModule({ overrides: { locateFile: () => wasm.default } });
    const detector = new BarcodeDetector({ formats: ['qr_code'] });
    return { value: (await detector.detect(canvas))[0]?.rawValue, wasm: wasm.default };
  })()`);
  assert.equal(result.value, "K7QM2X");
  assert.match(result.wasm, /zxing_reader.*\.wasm/);
  console.log("Production QR matrix decoded through the packaged ZXing WASM fallback in Chromium.");
} finally {
  socket?.close(); chrome?.kill(); await new Promise((r) => setTimeout(r, 100)); await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
}
