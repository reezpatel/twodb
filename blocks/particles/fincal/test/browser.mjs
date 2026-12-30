import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const axe = require("axe-core");
const origin = process.env.BLOCKS_DOCS_URL ?? "http://127.0.0.1:5174";
const particleModule = `/@fs${resolve("blocks/particles/keeper/index.tsx")}`;
const executable = process.env.CHROMIUM ?? "chromium";
const profile = await mkdtemp(join(tmpdir(), "fincal-particle-chromium-"));
const chrome = spawn(executable, ["--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
let socket;
const fail = async (error) => { console.error(error); try { socket?.close(); } catch {} chrome.kill(); await new Promise(r=>setTimeout(r,150)); await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); process.exit(1); };
try {
  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = "";
    const timer = setTimeout(() => reject(new Error(`Chromium debugging endpoint timeout: ${stderr}`)), 15_000);
    chrome.stderr.on("data", (chunk) => { stderr += chunk.toString(); const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/); if (match) { clearTimeout(timer); resolve(match[1]); } });
    chrome.once("error", reject);
    chrome.once("exit", (code) => reject(new Error(`Chromium exited (${code}): ${stderr}`)));
  });
  socket = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let serial = 0;
  const pending = new Map();
  const events = [];
  socket.onmessage = ({ data }) => { const message = JSON.parse(data); if (message.id) { const item = pending.get(message.id); if (item) { pending.delete(message.id); message.error ? item.reject(new Error(JSON.stringify(message.error))) : item.resolve(message.result); } } else events.push(message); };
  const call = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const id = ++serial; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) })); });
  const { targetId } = await call("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true });
  await call("Page.enable", {}, sessionId); await call("Runtime.enable", {}, sessionId); await call("Log.enable", {}, sessionId);
  const evaluate = async (expression) => { const result = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId); if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text); return result.result.value; };
  const waitFor = async (expression, label) => { for (let n = 0; n < 100; n++) { if (await evaluate(`Boolean(${expression})`)) return; await new Promise((r) => setTimeout(r, 60)); } throw new Error(`${label}: ${await evaluate("document.body.innerText.slice(0,1200)")}\n${JSON.stringify(events.filter(e => e.method === "Runtime.exceptionThrown" || e.method === "Log.entryAdded"))}`); };
  const click = (text) => evaluate(`(() => { const e = [...document.querySelectorAll('button,a')].find(e => e.textContent.trim() === ${JSON.stringify(text)} || e.getAttribute('aria-label') === ${JSON.stringify(text)}); if (!e) throw new Error('Missing control: ${text}'); e.click(); return true; })()`);
  const axeCheck = async () => { const result = await evaluate(`(async () => { if (!window.axe) { ${axe.source}; } return await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a','wcag2aa','wcag21aa'] } }).then(r => r.violations.map(v => ({ id:v.id, impact:v.impact, nodes:v.nodes.map(n => ({target:n.target,summary:n.failureSummary})) }))); })()`); return result; };
  await call('Page.navigate',{url:`${origin}/#fincal`},sessionId);
  await waitFor("document.querySelector('iframe') && [...document.querySelectorAll('button')].some(b=>b.getAttribute('aria-label')==='Screen')",'Fincal viewer');
  await new Promise(r=>setTimeout(r,1000));
  const paths=[];
  for(let i=0;i<65;i++){
    await evaluate(`(()=>{const p=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')==='Screen');p.click();return true})()`);
    await waitFor("document.querySelectorAll('[role=option]').length===65",'All screen options');
    await evaluate(`document.querySelectorAll('[role="option"]')[${i}].click()`);
    await waitFor("document.querySelector('iframe')",'Particle frame after selection');
    const path=await evaluate(`document.querySelector('iframe').contentWindow.location.hash.slice(1)`);
    if(!paths.includes(path)) paths.push(path);
  }
  assert.equal(paths.length, 65, 'Every registered Fincal screen is tested');
  console.log('Fincal registered screens', paths.length);
  for (const width of [1440,390]) {
    for (const path of paths) {
      await call('Page.navigate', {url:`${origin}/particle.html?id=fincal#${path}`},sessionId);
      await waitFor(`document.body.innerText.includes('Fincal') && !document.body.innerText.includes('Labelled mock screens')`, `${path} render`);
      await new Promise(r=>setTimeout(r,180));
      const overflow = await evaluate('document.documentElement.scrollWidth > window.innerWidth + 1');
      assert.equal(overflow,false,`${path} at ${width}px: horizontal document overflow`);
      if (width===1440 || path==='/fincal' || path.includes('dialog=')) {
        const violations=await axeCheck();
        assert.deepEqual(violations,[],`${path} at ${width}px: axe violations`);
      }
      const errors=events.filter(e=>e.method==='Runtime.exceptionThrown');
      assert.deepEqual(errors,[],`${path}: runtime exceptions`);
    }
  }
  await call('Page.navigate',{url:`${origin}/particle.html?id=fincal#/fincal/home`},sessionId);
  await waitFor("document.querySelector('[data-slot=\"cell-column-trend\"]')",'Cell trend on Home');
  await evaluate(`[...document.querySelectorAll('[role="tab"]')].find(e=>e.textContent.includes('Expenses')).click()`);
  await waitFor("[...document.querySelectorAll('[aria-label=\"Trend period\"] button')].some(b=>b.textContent==='Daily')",'Expense daily range');
  await evaluate(`[...document.querySelectorAll('[aria-label="Trend period"] button')].find(b=>b.textContent==='Daily').click()`);
  await evaluate(`document.querySelector('[data-slot="cell-column-trend"] [role="img"]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))`);
  await waitFor("document.querySelector('[data-slot=\"cell-column-trend\"] [aria-live]')?.textContent.length>0",'Keyboard trend inspection');
  await call('Page.navigate',{url:`${origin}/particle.html?id=fincal#/fincal/transactions`},sessionId);
  await waitFor("document.body.innerText.includes('Every rupee')",'Transaction ledger');
  await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='BigBasket').click()`);
  await waitFor("document.querySelector('[data-slot=\"drawer\"][data-side=\"right\"]') && document.body.innerText.includes('Every rupee')",'Right transaction drawer over ledger');
  await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Weekly vegetables and pantry').click()`);
  await waitFor("document.querySelector('textarea[aria-label=\"Transaction note\"]')",'Note edit mode');
  assert.equal(await evaluate(`[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Save')`),false,'Save hidden before edits');
  await evaluate(`(()=>{const p=document.querySelector('textarea[aria-label="Transaction note"]');const set=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;set.call(p,'Edited note');p.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await waitFor("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Save')",'Save appears only after note changes');
  await click('Save');
  await waitFor("document.body.innerText.includes('Edited note')",'Saved note view');
  await evaluate(`(()=>{const e=document.querySelector('[aria-label="Transaction actions"]');e.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerType:'mouse'}));e.click()})()`);
  await waitFor("document.body.innerText.includes('Edit transaction') && document.body.innerText.includes('Delete transaction')",'Transaction menu actions');
  await evaluate(`document.querySelector('button[aria-label="Close drawer"]').click()`);
  await waitFor("!document.querySelector('[role=dialog]')",'Drawer closed by backdrop');
  const addButtons=await evaluate(`[...document.querySelectorAll('button')].filter(b=>b.getAttribute('aria-label')==='Add transaction'||b.textContent.trim()==='Add transaction').map(b=>({slot:b.dataset.slot,placement:getComputedStyle(b).position}))`);
  assert.equal(addButtons.length,1,'One global add action, not repeated in the header and page');
  assert.equal(addButtons[0].slot,'fab','Fincal uses the shared FAB atom');
  assert.equal(addButtons[0].placement,'absolute','FAB is docked to the app content');
  await evaluate(`document.querySelector('[data-slot="checkbox"][aria-label="Select BigBasket"]').click()`);
  await waitFor("document.querySelector('[data-slot=\"floating-toolbar\"]')?.getAttribute('aria-label')==='1 transactions selected'",'Floating selection toolbar');
  const selection=await evaluate(`({visible:getComputedStyle(document.querySelector('[data-slot="floating-toolbar"]')).visibility,position:getComputedStyle(document.querySelector('[data-slot="floating-toolbar"]')).position,checkbox:document.querySelector('[aria-label="Select BigBasket"]').dataset.size,fab:document.querySelectorAll('[data-slot="fab"]').length})`);
  assert.equal(selection.visible,'visible'); assert.equal(selection.position,'absolute'); assert.equal(selection.checkbox,'sm'); assert.equal(selection.fab,1);
  await click('Clear');
  await waitFor("!document.querySelector('[data-slot=\"floating-toolbar\"]')",'Toolbar dismissed');
  await click('Add transaction');
  await waitFor("document.body.innerText.includes('Amount first')",'Quick add dialog from FAB');
  await evaluate(`(()=>{const p=[...document.querySelectorAll('input')].find(e=>e.placeholder==='Who was paid?');const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(p,'Test Grocer');p.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await click('Save transaction');
  await waitFor("document.body.innerText.includes('Test Grocer')",'Saved mock transaction');
  console.log('Quick add interaction passed');
} catch(error) { await fail(error); }
console.log('Fincal browser checks finished');
socket?.close(); chrome.kill(); await new Promise(r=>setTimeout(r,150)); await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});
