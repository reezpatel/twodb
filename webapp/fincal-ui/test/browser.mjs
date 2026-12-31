// Real Fincal plugin + hub + Chromium. Optional because it needs a browser:
//   CHROMIUM=chromium node test/browser.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { createServer as reservePort } from "node:net";
import axe from "axe-core";

const root = fileURLToPath(new URL("..", import.meta.url));
const repo = resolve(root, "../..");
const hub = resolve(repo, "webapp/twodb-hub");
const profile = await mkdtemp(join(tmpdir(), "fincal-browser-"));
const reservation = reservePort();
await new Promise((resolve) => reservation.listen(0, '127.0.0.1', resolve));
const publicPort = reservation.address().port;
await new Promise((resolve) => reservation.close(resolve));
const publicUrl = `http://localhost:${publicPort}`;
const server = spawn("cargo", ["run", "-q", "-p", "twodb-server", "--example", "fincal_browser"], { cwd: repo, env: { ...process.env, FINCAL_BROWSER_PUBLIC_URL: publicUrl }, stdio: ["pipe", "pipe", "pipe"] });
let backendLog = "";
server.stderr.on("data", (data) => { backendLog += data; });
const info = await new Promise((resolve, reject) => {
  let line = "";
  const timer = setTimeout(() => reject(new Error(`Fincal test server did not start: ${backendLog}`)), 120_000);
  server.stdout.on("data", (data) => {
    line += data;
    if (line.includes("\n")) { clearTimeout(timer); console.log("Browser: backend ready"); resolve(JSON.parse(line.split("\n")[0])); }
  });
  server.once("error", reject);
  server.once("exit", (code) => { if (!line.includes("\n")) { clearTimeout(timer); reject(new Error(`Fincal test server exited (${code}): ${backendLog}`)); } });
});
const web = await createServer({
  root: hub,
  configFile: false,
  plugins: [(await import(resolve(hub, "node_modules/@vitejs/plugin-react/dist/index.js"))).default(), (await import(resolve(hub, "node_modules/@tailwindcss/vite/dist/index.mjs"))).default()],
  server: { host: "127.0.0.1", port: publicPort, strictPort: true, proxy: { "/api": { target: info.url, ws: true } } },
  resolve: { dedupe: ["react", "react-dom", "@tanstack/react-query"] },
});
await web.listen();
const origin = publicUrl;
const pause = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));
const chrome = spawn(process.env.CHROMIUM ?? "chromium", ["--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
let socket;
try {
  console.log("Browser: Vite hub ready");
  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = "";
    const timer = setTimeout(() => reject(new Error(`Chromium debugging endpoint timeout: ${stderr}`)), 15_000);
    chrome.stderr.on("data", (chunk) => {
      stderr += chunk;
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
    chrome.once("error", reject);
  });
  socket = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let serial = 0;
  const pending = new Map();
  const events = [];
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const item = pending.get(message.id);
      if (item) { pending.delete(message.id); message.error ? item.reject(new Error(JSON.stringify(message.error))) : item.resolve(message.result); }
    } else events.push(message);
  };
  const call = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++serial;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  const { targetId } = await call("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true });
  await call("Page.enable", {}, sessionId);
  await call("Runtime.enable", {}, sessionId);
  await call("Log.enable", {}, sessionId);
  await call("Network.enable", {}, sessionId);
  await call("Network.setCookie", { name: "twodb-hub", value: info.cookie.split("=")[1], url: origin, httpOnly: true, sameSite: "Strict" }, sessionId);
  const evaluate = async (expression) => {
    const result = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  const waitFor = async (expression, label) => {
    for (let n = 0; n < 180; n++) {
      if (await evaluate(`Boolean(${expression})`)) return;
      await pause();
    }
    throw new Error(`Timed out: ${label}. Body: ${await evaluate("document.body?.innerText.slice(0,2500)")} Inputs: ${JSON.stringify(await evaluate("[...document.querySelectorAll('[data-slot=dialog-content] input')].map(e=>({value:e.value,label:e.getAttribute('aria-label')}))"))} Events: ${JSON.stringify(events.filter(e => ["Runtime.exceptionThrown", "Log.entryAdded"].includes(e.method)).slice(-12))}`);
  };
  const open = async (path, width = 1440, height = 1000) => {
    await call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 }, sessionId);
    await call("Page.navigate", { url: `${origin}/w/${info.workspace}/fincal${path}` }, sessionId);
    await waitFor("document.body?.innerText.includes('Fincal') && !document.body.innerText.includes('Reading your finances')", `${path} renders`);
    await pause(250);
    assert.equal(await evaluate("document.body?.innerText.includes('This page could not be shown')"), false, `${path}: React error`);
  };
  const click = async (label, exact = true) => {
    const clicked = await evaluate(`(() => { const items = [...document.querySelectorAll('button,a')].filter(e => { const name = e.getAttribute('aria-label') || e.textContent.trim(); return (${exact} ? name === ${JSON.stringify(label)} : name.includes(${JSON.stringify(label)})) && e.getClientRects().length && !e.disabled; }); const item = items.at(-1); if (!item) return false; item.click(); return true; })()`);
    assert.equal(clicked, true, `Click ${label}. Body: ${await evaluate("document.body?.innerText.slice(0,3000)")}`);
    await pause(160);
  };
  const pointer = async (selector) => {
    const point = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    assert.ok(point, `Pointer target ${selector}`);
    await call("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 }, sessionId);
    await call("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 }, sessionId);
    await pause(180);
  };
  const fill = async (label, value) => {
    const changed = await evaluate(`(() => { const label = [...document.querySelectorAll('label')].find(l => l.textContent.trim().startsWith(${JSON.stringify(label)})); const input = label?.control || [...document.querySelectorAll('input,textarea')].find(e => e.getAttribute('aria-label') === ${JSON.stringify(label)} || e.labels?.[0]?.textContent.trim().startsWith(${JSON.stringify(label)})); if (!input) return false; const setter = Object.getOwnPropertyDescriptor(input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set; setter.call(input, ${JSON.stringify(value)}); input.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    assert.equal(changed, true, `Fill ${label}. Body: ${await evaluate("document.body?.innerText.slice(0,3000)")}`);
    await waitFor(`(() => { const label = [...document.querySelectorAll('label')].find(l => l.textContent.trim().startsWith(${JSON.stringify(label)})); const input = label?.control || [...document.querySelectorAll('input,textarea')].find(e => e.getAttribute('aria-label') === ${JSON.stringify(label)} || e.labels?.[0]?.textContent.trim().startsWith(${JSON.stringify(label)})); return input?.value === ${JSON.stringify(value)}; })()`, `${label} accepted its value`);
    await pause(80);
  };
  const select = async (label, option) => {
    const menu = label === "Financial period";
    const clicked = await evaluate(`(() => { const trigger = document.querySelector('[aria-label='+JSON.stringify(${JSON.stringify(label)})+']'); if (!trigger) return false; trigger.click(); return true; })()`);
    assert.equal(clicked, true, `Open ${label} ${menu ? "menu" : "select"}`);
    const role = menu ? "menuitem" : "option";
    await waitFor(`[...document.querySelectorAll('[role=${role}]')].some(e=>e.textContent.trim()===` + JSON.stringify(option) + `)`, `${option} ${menu ? "menu" : "select"} option`);
    await evaluate(`[...document.querySelectorAll('[role=${role}]')].find(e=>e.textContent.trim()===${JSON.stringify(option)}).click()`);
    await pause(200);
  };
  const selectField = async (label, option) => {
    const clicked = await evaluate(`(() => { const label = [...document.querySelectorAll('label')].find(l => l.textContent.trim() === ${JSON.stringify(label)}); const control = label?.control || document.getElementById(label?.htmlFor); if (!control) return false; control.click(); return true; })()`);
    assert.equal(clicked, true, `Open ${label} select`);
    await waitFor("[...document.querySelectorAll('[role=option]')].some(e=>e.textContent.trim()==="+JSON.stringify(option)+")", `${option} select option`);
    await evaluate(`[...document.querySelectorAll('[role=option]')].find(e=>e.textContent.trim()===${JSON.stringify(option)}).click()`);
    await pause(120);
  };
  const checkAxe = async (name) => {
    const violations = await evaluate(`(async () => { if (!window.axe) { ${axe.source}; } return await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a','wcag2aa','wcag21aa'] }, rules: { 'color-contrast': { enabled: false } } }).then(r => r.violations.map(v => ({ id:v.id, impact:v.impact, nodes:v.nodes.map(n => n.target) }))); })()`);
    assert.deepEqual(violations, [], `${name}: axe violations`);
  };
  const api = (method, params) => evaluate(`fetch('/api/rpc',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:${JSON.stringify(method)},params:${JSON.stringify(params)},scope:{workspace:${JSON.stringify(info.workspace)},spaces:[]}})}).then(r=>r.json())`);

  console.log("Browser: real Fincal server ready");
  await open("/accounts");
  await click("Add account");
  await fill("Account name", "Everyday account");
  await fill("Opening balance", "1000");
  await click("Save account");
  await waitFor("document.body.innerText.includes('Everyday account')", "account saved through the real plugin");
  // Focusing a message must not keep it forever; the timer pauses only for a mouse or active touch.
  await evaluate("document.querySelector('[data-slot=toast]')?.setAttribute('tabindex','0'); document.querySelector('[data-slot=toast]')?.focus()");
  await pause(4300);
  assert.equal(await evaluate("document.querySelectorAll('[data-slot=toast]').length"), 0, "a focused success toast dismisses automatically");
  await open("/transactions");
  console.log("Browser: account created");
  await click("Add transaction");
  await fill("Amount", "12.50");
  await fill("Payee", "Local shop");
  await fill("Date", "2026-12-29");
  await fill("Note", "Receipt from the real browser test");
  await click("Add field");
  await fill("Field name", "Order");
  await fill("Field value", "ABC-123");
  await call("DOM.enable", {}, sessionId);
  const { root: documentNode } = await call("DOM.getDocument", {}, sessionId);
  const { nodeId: fileInput } = await call("DOM.querySelector", { nodeId: documentNode.nodeId, selector: "input[type=file]" }, sessionId);
  const receipt = resolve(root, "test/receipt.txt");
  const receiptBytes = await readFile(receipt);
  await call("DOM.setFileInputFiles", { nodeId: fileInput, files: [receipt] }, sessionId);
  await click("Save transaction");
  console.log("Browser: transaction saved");
  await waitFor("document.body.innerText.includes('Local shop')", "transaction saved through the real plugin");
  await waitFor("!document.body.innerText.includes('Save transaction')", "upload completed without a form error");
  await open("/transactions/2026-12-29");
  const rows = await api("fincal.transaction.list", { filter: { text: null, accounts: [], categories: [], payee: null, envelope: null, loan: null, tags: [], kinds: [], first_day: null, last_day: null, least: null, most: null, without_category: false, field: null, with_files: false }, after: null, count: 50 });
  assert.equal(rows.result.transactions.length, 1);
  assert.equal(rows.result.transactions[0].files.length, 1);
  assert.equal(rows.result.transactions[0].files[0].size, receiptBytes.length);
  const transactionId = rows.result.transactions[0].transaction.id;
  await open(`/transactions/${transactionId}?month=2026-12`);
  await waitFor("document.body.innerText.includes('Receipt from the real browser test')", "transaction details");
  const attachmentLink = await api("kernel.file.download_link", {
    table: "fincal__transaction_file",
    key: [transactionId, rows.result.transactions[0].files[0].id],
    file: rows.result.transactions[0].files[0].file,
    name: "receipt.txt",
  });
  const downloadedReceipt = await evaluate(`fetch(${JSON.stringify(attachmentLink.result)}).then(r=>r.arrayBuffer()).then(b=>Array.from(new Uint8Array(b)))`);
  assert.deepEqual(downloadedReceipt, Array.from(receiptBytes), "the receipt downloaded byte for byte");
  await click("Save receipt.txt");
  const menuPoint = await evaluate("(() => { const e = document.querySelector('[aria-label=\"Transaction actions\"]'); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
  await call("Input.dispatchMouseEvent", { type: "mousePressed", ...menuPoint, button: "left", clickCount: 1 }, sessionId);
  await call("Input.dispatchMouseEvent", { type: "mouseReleased", ...menuPoint, button: "left", clickCount: 1 }, sessionId);
  await pause(300);
  await waitFor("document.querySelector('[data-slot=dropdown-menu-content]')", "transaction actions menu opens");
  await pointer('[data-slot=dropdown-menu-item]');
  await waitFor("[...document.querySelectorAll('[data-slot=dialog-content] input')].some(i=>Number(i.value)===12.5) && [...document.querySelectorAll('[data-slot=dialog-content] input')].some(i=>i.value==='ABC-123')", "existing transaction values loaded");
  await fill("Note", "Edited receipt");
  await click("Save transaction");
  console.log("Browser: transaction edited");
  await waitFor("!document.body.innerText.includes('Edit transaction')", "edit saved");
  await open(`/transactions/${transactionId}?month=2026-12`);
  await waitFor("document.body.innerText.includes('Edited receipt')", "edited details");
  await call("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, sessionId);
  assert.equal(await evaluate("document.documentElement.scrollWidth > innerWidth + 1"), false, "phone details do not overflow");
  await checkAxe("transaction details on phone");
  await call("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" }, sessionId);

  console.log("Browser: create/edit/details passed");

  // Real server-generated files, including the XLSX ZIP signature, rather than only a click.
  for (const format of ["csv", "xlsx"]) {
    const result = await api("fincal.transaction.export", { filter: { text: null, accounts: [], categories: [], payee: null, envelope: null, loan: null, tags: [], kinds: [], first_day: null, last_day: null, least: null, most: null, without_category: false, field: null, with_files: false }, format });
    assert.ok(result.result?.startsWith("https://") || result.result?.startsWith("http://"), `${format} export returned a signed file link: ${JSON.stringify(result)}`);
    const file = await evaluate(`fetch(${JSON.stringify(result.result)}).then(r=>r.arrayBuffer()).then(b=>Array.from(new Uint8Array(b)))`);
    assert.ok(file.length > 100, `${format} export has data`);
    if (format === "csv") assert.ok(new TextDecoder().decode(new Uint8Array(file)).includes("Local shop"), "CSV has the saved payee");
    else assert.deepEqual(file.slice(0, 2), [80, 75], "XLSX is a real ZIP workbook");
  }
  console.log("Browser: CSV/XLSX export passed");

  await open("/settings");
  await click("New category");
  await fill("Name", "Groceries");
  await click("Save");
  await waitFor("document.body.innerText.includes('Groceries')", "shared category persisted");

  await open("/budgets");
  await click("New budget");
  await fill("Monthly limit", "5000");
  await click("Save");
  await waitFor("document.body.innerText.includes('Budgeted')", "budget persisted");
  await open("/envelopes");
  await click("New envelope");
  await fill("Envelope name", "Annual bills");
  await fill("Target (₹, optional)", "12000");
  await fill("Monthly top-up", "1000");
  await click("Save");
  await waitFor("document.body.innerText.includes('Annual bills')", "envelope persisted");
  await open("/goals");
  await click("New goal");
  await fill("Goal name", "Home deposit");
  await fill("Target amount", "500000");
  await fill("Target date", "2030-12-31");
  await click("Save");
  await waitFor("document.body.innerText.includes('Home deposit')", "goal persisted");
  await click("Add contribution");
  await fill("Amount", "25000");
  await fill("Note", "Initial saving");
  await click("Add contribution");
  await waitFor("document.body.innerText.includes('₹25,000')", "goal contribution persisted");
  console.log("Browser: budget, envelope, goal and contribution passed");

  await open("/investments");
  await click("Add investment");
  await fill("Name", "Family gold");
  await selectField("Kind", "Gold");
  await fill("Institution", "Safe deposit");
  await click("Save");
  await waitFor("document.body.innerText.includes('Family gold')", "investment persisted");
  await click("Record activity");
  await fill("Units", "10");
  await fill("Price per unit", "6500");
  await fill("Cash amount", "65000");
  await click("Save");
  await waitFor("!document.body.innerText.includes('Record investment activity')", "investment activity persisted");
  await click("Update value");
  await fill("Current value", "70000");
  await click("Save");
  await waitFor("document.body.innerText.includes('₹70,000')", "manual value persisted");
  const holding = await api("fincal.holding.list", { who: "Household", archived: false });
  const holdingId = holding.result[0].holding.id;
  await open(`/investments/${holdingId}`);
  await waitFor("document.body.innerText.includes('Edit holding')", "investment details");
  await click("Edit holding");
  await waitFor("[...document.querySelectorAll('[data-slot=dialog-content] input')].some(i=>i.value==='Family gold')", "investment edit loaded");
  await fill("Institution", "Bank locker");
  await click("Save");
  await waitFor("!document.body.innerText.includes('Edit investment')", "investment edit saved");

  await open("/loans");
  await click("Add loan");
  await fill("Loan name", "Home loan");
  await fill("Lender", "Test Bank");
  await fill("Original principal", "2000000");
  await fill("Current balance", "1800000");
  await fill("Monthly EMI", "17500");
  await fill("Expected end date", "2040-12-31");
  await click("Save");
  await waitFor("document.body.innerText.includes('Home loan')", "loan persisted");
  await click("Edit");
  await waitFor("[...document.querySelectorAll('[data-slot=dialog-content] input')].some(i=>i.value==='Home loan')", "loan edit loaded");
  await fill("Lender", "Home Bank");
  await click("Save");
  await waitFor("document.body.innerText.includes('Home Bank')", "loan edit persisted");

  await open("/settings/repeating");
  await click("Repeating");
  await click("New repeating transaction");
  await fill("Name", "Monthly rent");
  await fill("Amount", "25000");
  await fill("Starts on", "2026-12-01");
  await click("Save");
  await waitFor("document.body.innerText.includes('Monthly rent')", "repeating transaction persisted");
  await click("Edit");
  await waitFor("[...document.querySelectorAll('[data-slot=dialog-content] input')].some(i=>i.value==='Monthly rent')", "repeat edit loaded");
  await fill("Name", "Home rent");
  await click("Save");
  await waitFor("document.body.innerText.includes('Home rent')", "repeat edit persisted");

  await open("/plans");
  await fill("Plan name", "Retirement at 55");
  await click("Calculate");
  await waitFor("document.body.innerText.includes('Money lasts until')", "retirement calculation");
  await click("Save current scenario");
  await waitFor("document.body.innerText.includes('Saved plans') && document.body.innerText.includes('Retirement at 55')", "saved plan persisted");
  await click("Open plan");
  await waitFor("document.body.innerText.includes('Save changes')", "saved plan loaded");
  await fill("Plan name", "Retirement plan");
  await click("Save changes");
  await waitFor("document.body.innerText.includes('Retirement plan')", "plan edit persisted");
  await open("/calculators");
  await click("Calculate");
  await waitFor("document.body.innerText.includes('₹') && !document.body.innerText.includes('Enter values and calculate')", "calculator result");
  console.log("Browser: investments, loans, repeats, saved plans and calculators passed");
  for (const width of [1440, 390]) {
    for (const path of ["/home", "/transactions", "/accounts", "/suggestions", "/budgets", "/envelopes", "/goals", "/investments", "/loans", "/plans", "/calculators", "/settings"]) {
      await open(path, width, width === 390 ? 844 : 1000);
      assert.equal(await evaluate("document.documentElement.scrollWidth > innerWidth + 1"), false, `${path} at ${width}px: no horizontal overflow`);
      assert.equal(await evaluate("document.querySelectorAll('main').length >= 1"), true, `${path}: main landmark`);
    }
    await checkAxe(`${width}px settings`);
  }
  await open("/calculators", 390, 844);
  await click("Add transaction");
  await waitFor("document.querySelector('[data-slot=dialog-content]')", "mobile transaction dialog");
  const gutter = await evaluate("(() => { const r = document.querySelector('[data-slot=dialog-content]').getBoundingClientRect(); return { left:r.left, right:innerWidth-r.right, width:r.width, viewport:innerWidth }; })()");
  assert.ok(gutter.left >= 11.5 && gutter.right >= 11.5, `mobile dialog keeps a 12px gutter: ${JSON.stringify(gutter)}`);
  await click("Close");
  await open("/");
  assert.equal(await evaluate(`document.querySelector('[data-slot="page-header"] h2')?.textContent`), "Home", "Fincal root opens Home");
  await waitFor("document.body.innerText.includes('Financial trends')", "default Home financial trends");
  assert.equal(await evaluate("document.body.innerText.includes('Latest synced prices and manual asset values')"), false, "no dated asset-value caption");
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('[data-slot="cell-column-trend"]')).borderTopWidth`), "0px", "frameless financial trends");
  await open("/", 390, 844);
  await waitFor("document.querySelector('[data-slot=\"trend-metric-carousel\"]')", "real Home mobile carousel");
  const mobileMetric = await evaluate(`(()=>{const carousel=document.querySelector('[data-slot="trend-metric-carousel"]');return {ratio:carousel.firstElementChild.getBoundingClientRect().width/carousel.clientWidth,count:carousel.children.length}})()`);
  assert.ok(Math.abs(mobileMetric.ratio - .8) < .01, "real metric cards use 80% of their carousel");
  assert.equal(mobileMetric.count, 4);
  await click("Next metric");
  await waitFor("document.querySelector('[data-slot=\"trend-metric-carousel\"]').scrollLeft>0", "real carousel advances");
  await open("/home");
  const shortMonth = (offset) => new Intl.DateTimeFormat("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" }).format(new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + offset, 1)));
  const currentMonth = shortMonth(0);
  const previousMonth = shortMonth(-1);
  const periodIs = async (label) => waitFor(`document.querySelector('[aria-label="Financial period"]')?.textContent.trim() === ${JSON.stringify(label)}`, `${label} period label`);
  await periodIs(currentMonth);
  for (const [value, option] of [["last", previousMonth], ["3m", "3 months"], ["6m", "6 months"], ["1y", "1 year"], ["5y", "5 years"], ["lifetime", "Lifetime"]]) {
    await select("Financial period", option);
    await waitFor(`location.search.includes('period=${value}')`, `selected ${option}`);
    await periodIs(option);
  }
  await open("/transactions");
  await periodIs("Lifetime");
  assert.equal(await evaluate("document.querySelector('[aria-label=\"Transaction month\"]')"), null, "transactions use the global range");
  await select("Financial period", currentMonth);
  await call("Page.reload", {}, sessionId);
  await waitFor("document.body.innerText.includes('Fincal') && document.querySelector('[aria-label=\"Financial period\"]')", "app after reload");
  await periodIs(currentMonth);
  await select("Financial period", "6 months");
  assert.equal(await evaluate("localStorage.getItem('fincal.period')"), "6m");
  await call("Page.reload", {}, sessionId);
  await waitFor("document.body.innerText.includes('Fincal') && document.querySelector('[aria-label=\"Financial period\"]')", "app after second reload");
  await periodIs("6 months");
  await select("Financial period", currentMonth);
  console.log("Browser: global period presets, navigation and reload persistence passed");
  console.log("Fincal real hub: account/transaction create and edit, transaction details, all responsive routes, axe checks and mobile dialog gutters passed.");
} finally {
  socket?.close();
  const serverExited = new Promise((resolve) => server.once("exit", resolve));
  const exited = new Promise((resolve) => chrome.once("exit", resolve));
  // Close stdin first: the server then gracefully stops its child RustFS and removes temporary state.
  server.stdin.end();
  chrome.kill("SIGTERM");
  await Promise.race([serverExited, pause(5_000)]);
  if (server.exitCode === null) { server.kill("SIGTERM"); await Promise.race([serverExited, pause(2_000)]); }
  if (server.exitCode === null) server.kill("SIGKILL");
  await Promise.race([exited, pause(5_000)]);
  if (chrome.exitCode === null) chrome.kill("SIGKILL");
  await web.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  if (process.env.DEBUG_FINCAL) console.error(backendLog);
}
