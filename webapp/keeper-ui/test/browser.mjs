// Optional real Chromium + axe smoke test. It is explicit because some CI images
// have no browser. Run `pnpm --filter @twodb/keeper-ui test:browser` where Chromium
// is installed; set CHROMIUM to override the executable.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "../../keeper/node_modules/@tailwindcss/vite/dist/index.mjs";
import axe from "axe-core";

if (!process.env.CHROMIUM && !process.env.KEEPER_BROWSER_TEST) {
  console.log("Browser smoke skipped: set KEEPER_BROWSER_TEST=1 (or CHROMIUM) to run real Chromium + axe.");
  process.exit(0);
}
const executable = process.env.CHROMIUM ?? "chromium";
const profile = await mkdtemp(join(tmpdir(), "keeper-chromium-"));
const server = await createServer({
  root: new URL("..", import.meta.url).pathname,
  configFile: false,
  plugins: [react(), tailwindcss()],
  server: { port: 0, host: "127.0.0.1", watch: null },
  resolve: { dedupe: ["react", "react-dom", "@tanstack/react-query"] },
});
await server.listen();
const address = server.httpServer.address();
const origin = `http://127.0.0.1:${address.port}`;
const chrome = spawn(executable, ["--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
let socket;
try {
  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = "";
    const timer = setTimeout(() => reject(new Error(`Chromium debugging endpoint timeout: ${stderr}`)), 15_000);
    chrome.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
    chrome.once("error", reject);
    chrome.once("exit", (code) => { clearTimeout(timer); reject(new Error(`Chromium exited (${code}): ${stderr}`)); });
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
  await call("Network.setCacheDisabled", { cacheDisabled: true }, sessionId);
  const evaluate = async (expression) => {
    const result = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  const waitFor = async (expression, label) => {
    for (let n = 0; n < 120; n++) {
      if (await evaluate(`Boolean(${expression})`)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`Timed out waiting for ${label}. Body: ${await evaluate('document.body.innerText.slice(0,1000)')}. Events: ${JSON.stringify(events.filter(e => ['Runtime.exceptionThrown','Network.loadingFailed','Log.entryAdded'].includes(e.method)).slice(-10))}`);
  };
  const open = async (path, width, height) => {
    await call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 }, sessionId);
    // A full document navigation supplies a fresh initial entry to MemoryRouter.
    // Hash changes alone are not navigation and can test the previous screen.
    await call("Page.navigate", { url: `${origin}/test/demo.html?route=${encodeURIComponent(path)}` }, sessionId);
    await waitFor(`document.querySelector('[data-slot="breadcrumb"]') && document.body.innerText.includes('Labelled demo') && !document.body.innerText.includes('Loading Keeper…')`, `${path} render`);
    await new Promise((r) => setTimeout(r, 250));
  };
  const pointerClick = async (selector) => {
    await evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({block:'center'})`);
    await waitFor(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return false; const r=e.getBoundingClientRect(); return r.x >= 0 && r.y >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight && document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('button') === e.closest('button'); })()`, `Stable pointer target ${selector}`);
    const point = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
    await call("Input.dispatchMouseEvent", {type:'mousePressed',...point,button:'left',clickCount:1},sessionId);
    await call("Input.dispatchMouseEvent", {type:'mouseReleased',...point,button:'left',clickCount:1},sessionId);
  };
  const checkAxe = async (name) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    const source = axe.source;
    const result = await evaluate(`(async () => { if (!window.axe) { ${source}; } return await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a','wcag2aa','wcag21aa'] } }).then(r => r.violations.map(v => ({ id:v.id, impact:v.impact, nodes:v.nodes.map(n => n.target) }))); })()`);
    assert.deepEqual(result, [], `${name}: axe violations`);
  };
  const routes = [
    "/test/demo.html", "/boards", "/boards/board-product",
    "/boards/board-product/pins/pin-research",
    "/bookmarks", "/bookmarks/bookmark-storybook", "/deleted",
    "/profiles", "/profiles/profile-work", "/import",
    "/export", "/settings",
  ];
  // A query parameter is used only by this harness to inject the initial route.
  await evaluate(`window.__keeperTest = true`);
  for (const width of [1440, 390]) {
    for (const route of routes) {
      await open(route, width, width === 390 ? 844 : 1000);
      await waitFor(`document.body.innerText.includes('Labelled demo')`, "persistent demo label");
      const overflow = await evaluate(`document.documentElement.scrollWidth > window.innerWidth + 1`);
      assert.equal(overflow, false, `${route} at ${width}px: horizontal document overflow`);
      const grid = route === "/boards/board-product" ? "keeper-pin-grid" : undefined;
      if (grid) {
        const cards = "keeper-pin-card";
        const layout = await evaluate(`(()=>{const grid=document.querySelector('[data-slot="${grid}"]');const cards=[...grid.querySelectorAll('[data-slot="${cards}"]')];return {columns:getComputedStyle(grid).gridTemplateColumns.split(' ').length,tops:[...new Set(cards.map(card=>Math.round(card.getBoundingClientRect().top)))]}})()`);
        if (width === 390) assert.equal(layout.columns, 1, 'Mobile has one card column');
        else assert(layout.columns > 1, 'Desktop cards use multiple columns');
        if (width === 390) assert(layout.tops.length > 1, 'Cards stack vertically on mobile');
      }
      if (route.endsWith('#/bookmarks')) {
        assert.equal(await evaluate(`document.querySelector('[aria-label="Search bookmarks"]').closest('[data-slot="card"]') === null`), true, 'Search is not enclosed in a bordered card');
        assert.equal(await evaluate(`[...document.querySelectorAll('button,[role="combobox"]')].some(e => /source|sort bookmarks|archived|subfolders/i.test(e.textContent+' '+e.getAttribute('aria-label')))`), false, 'Only search and folder navigation filter the library');
        if (width === 1440) assert.equal(await evaluate(`getComputedStyle(document.querySelector('[data-slot="bookmark-file-tree"]').parentElement.nextElementSibling).borderLeftWidth`), '0px', 'No divider separates the file tree from content');
      }
      if (route.includes('/pins/')) {
        await waitFor(`document.querySelector('[aria-label="Choose pin attachments"]')?.multiple === true && document.querySelectorAll('[data-slot="attachments"] > li').length === 4`, 'Pin attachment data is rendered');
        const presentation = await evaluate(`({drawer:Boolean(document.querySelector('[data-slot="keeper-pin-detail-drawer"] [role="dialog"]')),board:Boolean(document.querySelector('[data-slot="keeper-pin-card"]')),back:Boolean(document.querySelector('[aria-label="Back to board"]'))})`);
        if (width === 1440) assert.deepEqual(presentation, {drawer:true,board:true,back:false}, 'Desktop pin details are a drawer over the board');
        else assert.deepEqual(presentation, {drawer:false,board:false,back:true}, 'Mobile pin details are a page with a back action');
        assert.equal(await evaluate(`document.body.innerText.includes('product-brief.pdf') && document.body.innerText.includes('research-notes.txt')`), true, 'Both pin attachment names are shown');
      }
      if (route.includes('/bookmarks/bookmark-')) {
        await waitFor(`document.body.innerText.includes('Private bookmark')`, 'Bookmark details are rendered');
        assert.equal(await evaluate(`document.querySelector('[aria-label="Choose pin attachments"]') === null && document.querySelector('[aria-label="Attachments"]') === null && document.querySelector('[data-slot="attachments"]') === null`), true, 'Bookmarks deliberately have no attachments');
      }
      if (route === "/test/demo.html") {
        assert.equal(await evaluate(`Boolean(document.querySelector('[data-slot="mobile-bottom-nav"]'))`), width === 390, 'Shared mobile navigation only renders on phones');
        assert.equal(await evaluate(`Boolean(document.querySelector('[data-slot="fab"][aria-label="New board"]'))`), true, 'Boards uses the contextual New board FAB at every width');
        assert.equal(await evaluate(`document.querySelector('[data-slot="page-header"]') === null && !document.body.innerText.includes('Boards with a point of view')`), true, 'Boards has no title, subtitle, or duplicate New board button');
        assert.equal(await evaluate(`(()=>{const list=document.querySelector('[data-slot="keeper-board-list"]');const rows=[...list.querySelectorAll('[data-slot="open-row"]')];return rows.length===2 && rows.every(row=>row.textContent.includes('member') && getComputedStyle(row).borderBottomWidth==='1px') && getComputedStyle(list.parentElement).paddingLeft==='0px'})()`), true, 'Boards are a joined edge-to-edge list with separators');
        assert.equal(await evaluate(`document.querySelector('[data-slot="keeper-board-list"]').textContent.includes('🧭') && document.querySelector('[data-slot="keeper-board-list"]').textContent.includes('📚')`), true, 'Board rows use their emoji icons');
        assert.equal(await evaluate(`!document.body.innerText.includes('Archived') && !document.body.innerText.includes('Old launch ideas')`), true, 'Archived boards and archive controls are not shown');
        assert.equal(await evaluate(`document.querySelector('[data-slot="business-sidebar-header"]') === null && document.querySelector('[aria-label="Open navigation"]') === null`), true, 'There is no pushed sidebar or header drawer button');
        assert.equal(await evaluate(`Boolean(document.querySelector('[data-slot="nav-rail"]'))`), width === 1440, 'Desktop uses a compact navigation rail instead of a sidebar');
        assert.equal(await evaluate(`document.querySelector('[data-slot="app-shell-header"]').getBoundingClientRect().height`), 48, 'The app header is compact');
        assert.equal(await evaluate(`document.querySelector('[aria-label="Quick add"]') === null`), true, 'The header has no duplicate Quick add action');
        assert.deepEqual(await evaluate(`[...document.querySelectorAll('[data-slot="breadcrumb"] li')].map(e => e.textContent.trim())`), ['Keeper', 'Boards'], 'The root route redirects to Boards with breadcrumbs');
        assert.deepEqual(await evaluate(`[...document.querySelectorAll('[data-slot="keeper-board-list"] [data-slot="open-row"] > button')].map(e => e.getAttribute('aria-label'))`), ['Product discovery', 'Weekend reading'], 'Every active board appears in the joined list without legacy archived boards');
        if (width === 390) {
          assert.deepEqual(await evaluate(`[...document.querySelectorAll('[data-slot="mobile-bottom-nav"] [data-slot="mobile-bottom-nav-item"]')].map(e => e.getAttribute('aria-label'))`), ['Boards', 'Bookmarks', 'Settings'], 'Mobile navigation ends with Settings');
          assert.equal(await evaluate(`document.querySelector('[aria-label="Open navigation"]') === null`), true, 'The mobile header has no drawer menu button');
          assert.equal(await evaluate(`(()=>{const fab=document.querySelector('[data-slot="fab"]').getBoundingClientRect();const nav=document.querySelector('[data-slot="mobile-bottom-nav"]').getBoundingClientRect();return fab.bottom <= nav.top})()`), true, 'The mobile FAB clears the bottom navigation');
        }
      }
      if (route === "/test/demo.html" || route === "/settings" || route.endsWith("#/bookmarks") || route.endsWith("#/profiles") || route.endsWith("#/settings") || route.includes('/pins/') || route.includes('/bookmarks/bookmark-')) await checkAxe(`${route} ${width}px`);
    }
  }
  await open('/settings', 390, 844);
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('[data-slot="keeper-settings-list"] [data-slot="open-row"] > button')].map(e=>e.getAttribute('aria-label'))`), ['General','Chrome sync','Deleted & archived','Import','Export'], 'Settings contains every former navigation destination');
  assert.equal(await evaluate(`document.querySelector('[data-slot="keeper-settings-detail"]').classList.contains('hidden') && document.querySelector('[data-slot="fab"]') === null`), true, 'Mobile Settings starts as a list without an add FAB');
  assert.equal(await evaluate(`document.querySelector('[data-slot="mobile-bottom-nav"] [aria-label="Settings"]').getAttribute('aria-current')`), 'page', 'Settings is the active last tab');
  await evaluate(`document.querySelector('[data-slot="keeper-settings-list"] [aria-label="Chrome sync"]').click()`);
  await waitFor(`document.body.innerText.includes('Pair a profile')`, 'Chrome sync opens inside Settings');
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('[data-slot="breadcrumb"] li')].map(e=>e.textContent.trim())`), ['Keeper','Settings','Chrome sync'], 'Settings detail has nested breadcrumbs');
  await open('/settings/deleted', 390, 844);
  await waitFor(`document.querySelector('[aria-label="Recoverable items"]')`, 'Deleted opens inside Settings');
  await open('/settings', 1440, 1000);
  await waitFor(`document.body.innerText.includes('Quick-add defaults')`, 'Desktop Settings opens General beside its list');
  assert.equal(await evaluate(`document.querySelector('[data-slot="keeper-settings-list"]').getBoundingClientRect().width > 250 && !document.querySelector('[data-slot="keeper-settings-detail"]').classList.contains('hidden')`), true, 'Desktop Settings uses list and detail panes');

  await open('/boards/board-product', 390, 844);
  await evaluate(`document.querySelector('[data-slot="fab"][aria-label="Add pin"]').click()`);
  await waitFor(`document.body.innerText.includes('Save to Keeper')`, 'Mobile FAB Quick add opens');
  assert.equal(await evaluate(`document.querySelector('[role="dialog"]')?.textContent.includes('Board pin')`), true, 'Mobile FAB Quick add retains the board context');
  await evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find(b => b.textContent.trim() === 'Cancel').click()`);

  const exceptions = events.filter((e) => e.method === "Runtime.exceptionThrown");
  assert.deepEqual(exceptions, [], "No browser runtime exceptions");

  await open("/bookmarks", 1440, 1000);
  await waitFor(`document.querySelector('[data-slot="keeper-bookmark-row"]')`, 'Compact bookmark rows');
  const row = '[data-slot="keeper-bookmark-row"]';
  assert.equal(await evaluate(`document.querySelector('${row}').getBoundingClientRect().height`), 32, 'Bookmark rows are one compact line');
  assert.equal(await evaluate(`document.querySelector('${row}').querySelector('a').textContent.includes('https://storybook.js.org/docs')`), true, 'The URL appears beside the title on hover or focus');
  await evaluate(`document.querySelector('${row} [aria-label^="Open "]').focus()`);
  await waitFor(`getComputedStyle(document.querySelector('${row} [aria-label^="Open "]')).opacity === '1'`, 'Hover link also appears on keyboard focus');
  await pointerClick(`${row} [aria-label^="Actions for "]`);
  await waitFor(`document.querySelector('[role="menu"]')`, 'Bookmark menu opens');
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].map(e=>e.textContent.trim())`), ['Edit', 'Move to folder', 'Delete']);
  await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find(e=>e.textContent.trim()==='Edit').click()`);
  await waitFor(`document.querySelector('[role="dialog"]')`, 'Edit dialog opens');
  await evaluate(`(()=>{const e=document.querySelector('[role="dialog"] input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'Compact bookmark edited');e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find(e=>e.textContent.trim()==='Save changes').click()`);
  await waitFor(`document.body.innerText.includes('Compact bookmark edited')`, 'Bookmark edits persist');
  await pointerClick(`${row} [aria-label^="Actions for "]`);
  await waitFor(`document.querySelector('[role="menu"]')`, 'Delete menu opens');
  await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find(e=>e.textContent.trim()==='Delete').click()`);
  await waitFor(`document.querySelector('[role="dialog"]')`, 'Delete confirmation opens');
  await evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find(e=>e.textContent.trim()==='Delete bookmark').click()`);
  await waitFor(`!document.body.innerText.includes('Compact bookmark edited') && document.querySelector('[role="dialog"]') === null`, 'Deleted bookmark leaves the list');

  // Real keyboard and mutation flow, not only a route smoke test.
  await open("/bookmarks", 1440, 1000);
  await waitFor(`document.querySelector('[data-tree-row="__keeper_root__"]')`, 'Unified Bookmarks root');
  await evaluate(`(()=>{const row=document.querySelector('[data-slot="keeper-bookmark-row"]');const data=new DataTransfer();window.__dropFeedbackDrag=data;row.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:data}));document.querySelector('[data-drop-folder="folder-reading"]').dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:data}));})()`);
  await waitFor(`document.querySelector('[data-drop-folder="folder-reading"]').getAttribute('data-drop-active') === 'true' && getComputedStyle(document.querySelector('[data-drop-folder="folder-reading"]')).outlineStyle === 'solid' && getComputedStyle(document.querySelector('[data-drop-folder="folder-reading"]')).outlineWidth === '2px'`, 'The hovered folder has visible drop feedback');
  await evaluate(`document.querySelector('[data-drop-folder="folder-reading"]').dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:window.__dropFeedbackDrag}))`);
  await waitFor(`document.querySelector('[data-drop-folder="folder-reading"]').getAttribute('data-drop-active') !== 'true'`, 'Drop feedback clears after the move');
  await evaluate(`(()=>{const row=document.querySelector('[data-slot="keeper-bookmark-row"]');const data=new DataTransfer();row.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:data}));document.querySelector('[data-drop-folder="__keeper_root__"]').dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:data}));})()`);
  await waitFor(`document.querySelector('[data-drop-folder="__keeper_root__"]').getAttribute('data-drop-active') === 'true'`, 'The Bookmarks root is highlighted as a drop target');
  await evaluate(`document.querySelector('[data-slot="keeper-bookmark-row"]').dispatchEvent(new DragEvent('dragend',{bubbles:true}))`);
  await waitFor(`document.querySelector('[data-drop-folder="__keeper_root__"]').getAttribute('data-drop-active') !== 'true'`, 'Cancelling a drag clears the root highlight');

  await open("/bookmarks", 1440, 1000);
  await waitFor(`document.querySelector('[data-tree-row="__keeper_root__"]')`, 'Unified Bookmarks root');
  assert.equal(await evaluate(`[...document.querySelectorAll('[role="treeitem"]')].some(e=>['All bookmarks','Unsorted'].includes(e.getAttribute('aria-label')))`), false, 'No separate All bookmarks or Unsorted tree entries remain');
  await evaluate(`(()=>{const row=document.querySelector('[data-slot="keeper-bookmark-row"]');const data=new DataTransfer();row.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:data}));const target=document.querySelector('[data-drop-folder="__keeper_root__"]');target.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:data}));target.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:data}));})()`);
  await waitFor(`document.querySelector('[aria-label="Select Storybook documentation"]')`, 'Root drop completes');
  await pointerClick('[data-slot="keeper-bookmark-row"] [aria-label^="Actions for "]');
  await waitFor(`document.querySelector('[role="menu"]')`, 'Root bookmark menu');
  await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find(e=>e.textContent.trim()==='Move to folder').click()`);
  await waitFor(`document.querySelector('[role="dialog"]')`, 'Root bookmark edit location');
  await evaluate(`document.querySelector('[aria-label="Destination folder"]').click()`);
  await waitFor(`document.querySelector('[role="option"][aria-selected="true"]')?.textContent.includes('Unsorted')`, 'The root represents a bookmark without a folder');
  await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);

  await open("/bookmarks", 1440, 1000);
  await waitFor(`document.querySelector('[aria-label="Select Storybook documentation"]')`, 'Selection controls');
  assert(await evaluate(`Boolean(document.querySelector('[data-slot="keeper-folder-row"]'))`), 'Nested folders are visible in the list');
  await evaluate(`document.querySelector('[aria-label="Select Storybook documentation"]').click()`);
  await evaluate(`document.querySelector('[aria-label="Select Radix UI primitives"]').dispatchEvent(new MouseEvent('click',{shiftKey:true,bubbles:true}))`);
  await waitFor(`document.body.innerText.includes('3 selected')`, 'Shift-click selects a range');
  await evaluate(`document.querySelector('[aria-label="Select Storybook documentation"]').focus()`);
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'a',code:'KeyA',modifiers:2},sessionId);
  await call('Input.dispatchKeyEvent',{type:'keyUp',key:'a',code:'KeyA',modifiers:2},sessionId);
  await waitFor(`[...document.querySelectorAll('[role="checkbox"]')].filter(e=>e.getAttribute('aria-checked')==='true').length === document.querySelectorAll('[role="checkbox"]').length`, 'Cmd/Ctrl+A selects all visible items');
  await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await waitFor(`!document.body.innerText.includes('15 selected')`, 'Escape clears the selection');
  await pointerClick(`${row} [aria-label^="Actions for "]`);
  await waitFor(`document.querySelector('[role="menu"]')`, 'Move menu');
  await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find(e=>e.textContent.trim()==='Move to folder').click()`);
  await waitFor(`document.querySelector('[role="dialog"]')`, 'Move dialog');
  await evaluate(`document.querySelector('[aria-label="Destination folder"]').click()`);
  await waitFor(`[...document.querySelectorAll('[role="option"]')].some(e=>e.textContent.trim()==='Reading')`, 'Move options');
  await evaluate(`[...document.querySelectorAll('[role="option"]')].find(e=>e.textContent.trim()==='Reading').click()`);
  await evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find(e=>e.textContent.trim()==='Move').click()`);
  await waitFor(`document.querySelector('[role="dialog"]') === null`, 'Move completes');
  await evaluate(`document.querySelector('[data-tree-row="folder-reading"]').click()`);
  await waitFor(`document.querySelector('[aria-label="Select Storybook documentation"]')`, 'Moved bookmark appears in Reading');
  await open('/bookmarks',1440,1000);
  await waitFor(`document.querySelector('[data-tree-row="folder-work"]')`, 'Tree move source');
  await evaluate(`(()=>{const source=document.querySelector('[data-tree-row="folder-work"]');const target=document.querySelector('[data-drop-folder="folder-reading"]');const data=new DataTransfer();source.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:data}));target.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:data}));target.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:data}));})()`);
  await waitFor(`document.querySelector('[data-tree-row="folder-reading"]')`, 'Refreshed folder tree');
  await evaluate(`document.querySelector('[data-tree-row="folder-reading"]').focus()`);
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39},sessionId);
  await call('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39},sessionId);
  await waitFor(`document.querySelector('[data-tree-row="folder-work"]')?.getAttribute('aria-level') === '3'`, 'Folder subtree moves from the tree');
  await waitFor(`[...document.querySelectorAll('[data-slot="keeper-folder-row"]')].some(e=>e.textContent.includes('Design systems'))`, 'Nested folder follows its moved parent in the library');
  await evaluate(`[...document.querySelectorAll('[data-slot="keeper-folder-row"]')].find(e=>e.textContent.includes('Design systems')).querySelector('button:not([role="checkbox"])').click()`);
  await waitFor(`document.body.innerText.includes('Radix UI primitives')`, 'Nested bookmarks follow the moved folder');

  await open("/test/demo.html", 1440, 1000);
  await evaluate(`document.activeElement?.blur(); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }))`);
  await waitFor(`document.body.innerText.includes('Save to Keeper')`, 'Quick add opens from its shortcut');
  const fill = (label, value) => evaluate(`(() => {
    const labelElement = [...document.querySelectorAll('label')].find(l => l.textContent.trim().startsWith(${JSON.stringify(label)}));
    const field = labelElement?.htmlFor ? document.getElementById(labelElement.htmlFor) : [...document.querySelectorAll('input')].find(i => i.labels?.[0]?.textContent?.startsWith(${JSON.stringify(label)}));
    if (!field) throw new Error('Missing field ${label}');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(field, ${JSON.stringify(value)});
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  assert.equal(await evaluate(`[...document.querySelectorAll('label')].some(label => /tags/i.test(label.textContent))`), false, 'Bookmark Quick Add has no tag field');
  await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Board pin')?.click()`);
  await waitFor(`[...document.querySelectorAll('label')].some(label => label.textContent.trim() === 'Tags')`, 'Pin Quick Add retains pin tags');
  await waitFor(`document.querySelector('[aria-label="Choose pin attachments"]')?.multiple === true`, 'Pin Quick Add offers multiple attachments');
  await evaluate(`(()=>{const input=document.querySelector('[aria-label="Choose pin attachments"]');const transfer=new DataTransfer();transfer.items.add(new File(['Quick add one'],'quick-one.txt',{type:'text/plain'}));transfer.items.add(new File(['Quick add two'],'quick-two.pdf',{type:'application/pdf'}));Object.defineProperty(input,'files',{configurable:true,value:transfer.files});input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await waitFor(`document.body.innerText.includes('quick-one.txt') && document.body.innerText.includes('quick-two.pdf')`, 'Quick Add lists both selected pin files');
  await fill('URL', 'https://example.com/quick-add-pin');
  await fill('Your title', 'Quick Add pin with files');
  await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Save pin').click()`);
  await waitFor(`document.body.innerText.includes('Quick Add pin with files') && document.querySelector('[aria-label="Choose pin attachments"]') && document.body.innerText.includes('quick-one.txt') && document.body.innerText.includes('quick-two.pdf')`, 'Quick Add saves the pin and uploads both files');
  assert.equal(await evaluate(`document.body.innerText.includes('Some files need another upload')`), false, 'Successful Quick Add has no partial-upload warning');
  await checkAxe('Quick Add pin attachments');

  await open('/boards/board-product', 1440, 1000);
  await evaluate(`document.querySelector('[data-slot="fab"][aria-label="Add pin"]').click()`);
  await waitFor(`document.querySelector('[aria-label="Choose pin attachments"]')`, 'Pin Quick Add opens from a board');
  await evaluate(`window.failQuickAddUploads=true;window.quickAddUploadAttempts=0`);
  await evaluate(`(()=>{const input=document.querySelector('[aria-label="Choose pin attachments"]');const transfer=new DataTransfer();transfer.items.add(new File(['Retry this file'],'quick-retry.txt',{type:'text/plain'}));Object.defineProperty(input,'files',{configurable:true,value:transfer.files});input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await fill('URL', 'https://example.com/quick-add-retry');
  await fill('Your title', 'Quick Add pin needing retry');
  await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Save pin').click()`);
  await waitFor(`document.body.innerText.includes('Quick Add pin needing retry') && document.body.innerText.includes('Some files need another upload') && document.body.innerText.includes('quick-retry.txt')`, 'An interrupted Quick Add keeps the pin and shows the failed file');
  assert.equal(await evaluate(`document.querySelectorAll('[data-slot="attachments"] > li').length`), 1, 'A failed upload does not become an acknowledged attachment');
  await evaluate(`window.failQuickAddUploads=false`);
  await evaluate(`document.querySelector('[data-slot="keeper-pin-detail-drawer"] [aria-label="Actions for quick-retry.txt"]').scrollIntoView({block:'center'})`);
  await pointerClick('[data-slot="keeper-pin-detail-drawer"] [aria-label="Actions for quick-retry.txt"]');
  await waitFor(`document.querySelector('[role="menu"]')`, 'Quick Add retry actions');
  await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find(e=>e.textContent.trim()==='Retry upload').click()`);
  await waitFor(`!document.body.innerText.includes('Some files need another upload') && document.querySelectorAll('[data-slot="attachments"] > li').length === 1 && document.body.innerText.includes('quick-retry.txt')`, 'Retry acknowledges the file and clears the warning');
  assert.equal(await evaluate(`window.quickAddUploadAttempts`), 2, 'Retry uploads the original file rather than creating another pin');
  await checkAxe('Quick Add failed attachment retry');

  await open('/bookmarks', 1440, 1000);
  assert.equal(await evaluate(`document.querySelector('[data-slot="page-header"] button') === null`), true, 'Bookmarks header has no duplicate Add bookmark button');
  await evaluate(`document.querySelector('[data-slot="fab"][aria-label="Add bookmark"]').click()`);
  await waitFor(`document.body.innerText.includes('Save to Keeper')`, 'Quick add reopens for a bookmark');
  assert.equal(await evaluate(`document.querySelector('[aria-label="Choose pin attachments"]') === null`), true, 'Bookmark Quick Add has no attachment picker');
  await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Private bookmark')?.click()`);
  await waitFor(`![...document.querySelectorAll('label')].some(label => /tags/i.test(label.textContent))`, 'Switching back hides pin-only tags');
  await fill('URL', 'https://example.com/browser-test');
  await fill('Your title', 'Browser interaction saved link');
  await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save bookmark')?.click()`);
  await waitFor(`document.body.innerText.includes('Browser interaction saved link')`, 'Bookmark saved through the real dialog');
  await checkAxe('Quick add interaction result');

  await open("/boards/board-product?section=section-research&tag=design&kind=link&archived=1", 1440, 1000);
  await waitFor(`document.querySelector('[data-slot="keeper-pin-card"] button')`, 'automatic pin rows');
  assert.equal(await evaluate(`document.querySelector('[aria-label="Search this board"]') === null`), true, 'Board-local search is removed');
  assert.equal(await evaluate(`[...document.querySelectorAll('button,[role="combobox"]')].some(e=>/^Filter by (section|tag|pin kind)$/.test(e.getAttribute('aria-label'))) || [...document.querySelectorAll('button')].some(b=>b.textContent.includes('Clear filters'))`), false, 'Board filter controls are removed');
  assert.equal(await evaluate(`[...document.querySelectorAll('button')].some(b=>/Archived pins|View active/.test(b.textContent))`), false, 'Boards have no archived-pin view');
  assert.equal(await evaluate(`document.body.innerText.includes('3 active pins · newest first · shared with explicit members')`), false, 'Board subtitle is removed');
  assert.equal(await evaluate(`document.body.innerText.includes('A shared reading list for our next product cycle.')`), false, 'Board description is removed');
  assert.equal(await evaluate(`document.querySelectorAll('[data-slot="keeper-pin-card"]').length`), 1, 'The selected section filters pins');
  assert.equal(await evaluate(`[...document.querySelectorAll('[role="group"][aria-label="Pin sections"] button')].find(e=>e.textContent==='Research')?.getAttribute('aria-pressed')`), 'true', 'Section badge has a selected state');
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('[role="group"][aria-label="Pin sections"] button')].map(e=>e.textContent.trim())`), ['All','Research','Reference',''], 'Section badges and the plus badge are shown');
  await evaluate(`[...document.querySelectorAll('[role="group"][aria-label="Pin sections"] button')].find(e=>e.textContent==='All').click()`);
  await waitFor(`document.querySelectorAll('[data-slot="keeper-pin-card"]').length === 3`, 'All badge restores all pins');
  await evaluate(`document.querySelector('[aria-label="Add section"]').click()`);
  await waitFor(`document.querySelector('[role="dialog"]')`, 'Plus badge opens the add-section dialog');
  await evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find(b=>b.textContent.trim()==='Cancel').click()`);
  await evaluate(`document.querySelector('[aria-label="Add section"]').click()`);
  await fill('Section name', 'Inbox');
  await evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find(b=>b.textContent.trim()==='Add section').click()`);
  await waitFor(`[...document.querySelectorAll('[role="group"][aria-label="Pin sections"] button')].some(b=>b.textContent==='Inbox')`, 'A new section appears as a badge');
  assert.equal(await evaluate(`document.body.innerText.includes('All pins') || document.body.innerText.includes('pins · newest created first') || document.body.innerText.includes('Newest pins first. Edits do not change their position.')`), false, 'Pin-list labels and ordering explanation are removed');
  await evaluate(`(()=>{const e=document.querySelector('input[aria-label="Search Keeper"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'Storybook');e.dispatchEvent(new Event('input',{bubbles:true}));e.focus();})()`);
  await waitFor(`[...document.querySelectorAll('[aria-label="Global search results"] button')].some(e=>e.textContent.includes('Bookmark'))`, 'Desktop global search covers bookmarks');
  await evaluate(`[...document.querySelectorAll('[aria-label="Global search results"] button')].find(e=>e.textContent.includes('Storybook documentation')).click()`);
  await waitFor(`document.body.innerText.includes('Private bookmark')`, 'Global result opens the bookmark');
  await open('/boards/board-product',390,844);
  await waitFor(`document.querySelector('button[aria-label="Search Keeper"]')`, 'Mobile search icon');
  assert.equal(await evaluate(`document.querySelector('input[aria-label="Search Keeper"]') === null`), true, 'Mobile header has only a search icon');
  await evaluate(`document.querySelector('button[aria-label="Search Keeper"]').click()`);
  await waitFor(`document.querySelector('[role="dialog"] input[aria-label="Search Keeper"]')`, 'Mobile search opens a dialog');
  await evaluate(`(()=>{const e=document.querySelector('[role="dialog"] input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'Interview');e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await waitFor(`[...document.querySelectorAll('[aria-label="Global search results"] button')].some(e=>e.textContent.includes('Interview prompts'))`, 'Mobile dialog searches all pins');
  await evaluate(`[...document.querySelectorAll('[aria-label="Global search results"] button')].find(e=>e.textContent.includes('Interview prompts')).click()`);
  await waitFor(`document.body.innerText.includes('Interview prompts')`, 'Mobile search result opens its pin');

  await open("/boards/board-product", 1440, 1000);
  await waitFor(`document.querySelector('[data-slot="keeper-pin-card"] button')`, 'automatic pin rows');
  assert.equal(await evaluate(`[...document.querySelectorAll('button:not([data-slot="fab"])')].some(b=>/Add (pin|the first pin)/.test(b.textContent))`), false, 'Board-local Add pin buttons are removed');
  await open('/deleted', 1440, 1000);
  await waitFor(`document.body.innerText.includes('Deleted & archived')`, 'Recovery opens');
  assert.equal(await evaluate(`document.body.innerText.includes('Board pins') || document.querySelector('[aria-label="Filter Deleted item kind"]')?.textContent.includes('Pins')`), false, 'Pin recovery is removed');
  assert.equal(await evaluate(`document.querySelector('[aria-label="Filter Deleted item kind"]')?.textContent.includes('Boards') || document.body.innerText.includes('Old launch ideas')`), false, 'Board recovery and archived-board labels are removed');
  await open("/boards/board-product", 1440, 1000);
  await waitFor(`document.querySelector('[aria-label="Open pin: Design systems, from foundations to governance"]')`, 'Pin card available to open');
  await evaluate(`document.querySelector('[aria-label="Open pin: Design systems, from foundations to governance"]').click()`);
  await waitFor(`document.querySelector('[data-slot="keeper-pin-detail-drawer"] [aria-label="Choose pin attachments"]') && document.querySelector('[data-slot="keeper-pin-card"]')`, 'A pin card opens a desktop drawer over the board');
  assert.equal(await evaluate(`Math.round(document.querySelector('[data-slot="keeper-pin-detail-drawer"] [role="dialog"]').getBoundingClientRect().width)`), 448, 'Pin drawer matches Fincal transaction detail width');
  assert.equal(await evaluate(`[...document.querySelectorAll('[data-slot="keeper-pin-detail-drawer"] button')].some(e=>['Edit pin','Move or copy','Open original link'].includes(e.textContent.trim()))`), false, 'Pin drawer has no standalone action buttons');
  await pointerClick('[aria-label="Pin actions"]');
  await waitFor(`document.querySelector('[role="menu"]')`, 'Pin actions menu opens');
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].map(e=>e.textContent.trim())`), ['Edit pin','Open original link','Move or copy'], 'All pin actions live in the header menu');
  await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find(e=>e.textContent.trim()==='Edit pin').click()`);
  await waitFor(`document.querySelector('[data-slot="keeper-pin-detail-drawer"] input')`, 'Edit pin opens the editor inside the drawer');
  await evaluate(`[...document.querySelectorAll('[data-slot="keeper-pin-detail-drawer"] button')].find(e=>e.textContent.trim()==='Cancel').click()`);
  await waitFor(`document.querySelector('[data-slot="keeper-pin-detail-drawer"] [data-slot="kv-field"]')`, 'Cancel returns to drawer metadata');
  await evaluate(`document.querySelector('[data-slot="keeper-pin-detail-drawer"] [aria-label="Close drawer"]').click()`);
  await waitFor(`!document.querySelector('[data-slot="keeper-pin-detail-drawer"] [role="dialog"]') && document.querySelector('[data-slot="keeper-pin-card"]')`, 'Closing the desktop drawer returns to the board');
  await evaluate(`document.querySelector('[aria-label="Open pin: Design systems, from foundations to governance"]').click()`);
  await waitFor(`document.querySelector('[data-slot="keeper-pin-detail-drawer"] [role="dialog"]')`, 'Desktop drawer reopens');
  await call('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'},sessionId);
  await call('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape'},sessionId);
  await waitFor(`!document.querySelector('[data-slot="keeper-pin-detail-drawer"] [role="dialog"]')`, 'Escape closes the pin drawer');
  await open("/boards/board-product", 390, 844);
  await evaluate(`document.querySelector('[aria-label="Open pin: Design systems, from foundations to governance"]').click()`);
  await waitFor(`document.querySelector('[aria-label="Back to board"]') && document.querySelector('[data-slot="keeper-pin-detail-content"] [data-slot="kv-field"]') && !document.querySelector('[data-slot="keeper-pin-detail-drawer"] [role="dialog"]')`, 'The same pin opens as a page on mobile');
  const mobileDetail = await evaluate(`(()=>{const content=document.querySelector('[data-slot="keeper-pin-detail-content"]');return {fields:[...content.querySelector('.grid.border-y').querySelectorAll('[data-slot="kv-field"]')].map(e=>e.textContent.trim()),headings:[...content.querySelectorAll('h3')].map(e=>e.textContent),metadataClosed:content.querySelector('[data-slot="keeper-link-metadata"] button')?.getAttribute('aria-expanded')==='false',cards:content.querySelectorAll('[data-slot="card"]').length,history:content.textContent.includes('Pin history'),standaloneActions:[...document.querySelectorAll('button')].some(e=>['Edit pin','Move or copy','Open original link'].includes(e.textContent.trim()))}})()`);
  assert.deepEqual(mobileDetail.fields, ['TypeLink pin','BoardProduct discovery','SectionResearch','LinkNielsen Norman Group','Tagsresearch'], 'Mobile uses the drawer KV fields');
  assert.deepEqual(mobileDetail.headings, ['Note','Attachments'], 'Mobile follows the drawer content order');
  assert.equal(mobileDetail.metadataClosed, true, 'Link metadata is collapsed by default on mobile');
  assert.equal(mobileDetail.cards, 0, 'The old mobile cards are removed');
  assert.equal(mobileDetail.history && mobileDetail.standaloneActions, false, 'Old history and standalone action controls stay removed');
  await pointerClick('[aria-label="Pin actions"]');
  await waitFor(`document.querySelector('[role="menu"]')`, 'Mobile pin actions menu opens');
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].map(e=>e.textContent.trim())`), ['Edit pin','Open original link','Move or copy'], 'Mobile has the same actions as the drawer');
  await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await evaluate(`document.querySelector('[aria-label="Back to board"]').click()`);
  await waitFor(`document.querySelector('[data-slot="keeper-pin-card"]') && !document.querySelector('[aria-label="Choose pin attachments"]')`, 'Mobile back returns to the board');

  await open('/boards/board-product/pins/pin-research', 1440, 1000);
  await waitFor(`document.querySelector('[data-slot="keeper-pin-detail-drawer"] [data-slot="kv-field"]') && document.querySelector('[aria-label="Choose pin attachments"]')`, 'Pin details open');
  assert.equal(await evaluate(`document.querySelector('[data-slot="keeper-link-metadata"] button').getAttribute('aria-expanded')`), 'false', 'Link metadata starts collapsed on desktop');
  await evaluate(`document.querySelector('[data-slot="keeper-link-metadata"] button').click()`);
  assert.equal(await evaluate(`document.querySelector('[data-slot="keeper-link-metadata"] button').getAttribute('aria-expanded')`), 'true', 'Link metadata expands on demand');
  const linkedFields = await evaluate(`(()=>{const panel=document.querySelector('[data-slot="keeper-link-metadata"]');return {fields:[...panel.querySelectorAll('[data-slot="kv-field"]')].map(e=>e.textContent.trim()),refresh:[...panel.querySelectorAll('button')].some(e=>/refresh/i.test(e.textContent+' '+e.getAttribute('aria-label'))),finalLink:panel.querySelector('a')?.getAttribute('href')}})()`);
  assert.deepEqual(linkedFields.fields, ['StatusMetadata ready','Link healthLink reachable','FetchedDec 28, 2026, 2:00 PM','Fetched titleDesign Systems 101','DescriptionA practical introduction to design systems and the shared language they create.','SiteNielsen Norman Group','Final URLhttps://www.nngroup.com/articles/design-systems-101/'], 'Link metadata uses Fincal-style key/value fields');
  assert.equal(linkedFields.refresh, false, 'Link metadata has no refresh icon or action');
  assert.equal(linkedFields.finalLink, 'https://www.nngroup.com/articles/design-systems-101/', 'Final URL is an actionable KV field');
  const detailLayout = await evaluate(`(()=>{const drawer=document.querySelector('[data-slot="keeper-pin-detail-drawer"]');const meta=drawer.querySelector('[data-slot="keeper-link-metadata"]');const headings=[...drawer.querySelectorAll('h3')].map(e=>e.textContent);const attachments=drawer.querySelector('[data-slot="keeper-pin-attachments"]');return {headings,metadataBorder:meta.closest('[data-slot="card"]')!==null,secondary:meta.textContent.includes('Fetched by the server'),attachmentCard:attachments.closest('[data-slot="card"]')!==null,attachmentColumns:getComputedStyle(attachments.querySelector('[data-slot="attachments"]')).gridTemplateColumns,addIcon:Boolean(attachments.querySelector('[aria-label="Add attachment"]'))}})()`);
  assert.deepEqual(detailLayout.headings, ['Note','Attachments'], 'Link metadata is between the primary KV fields and note');
  await waitFor(`document.querySelector('[data-slot="keeper-media-preview"] video')?.readyState >= 1`, 'The first video attachment is decrypted and rendered instead of the earlier image');
  const media = await evaluate(`(()=>{const preview=document.querySelector('[data-slot="keeper-media-preview"]');const video=preview?.querySelector('video');const image=preview?.querySelector('img');const primary=preview?.closest('[data-slot="keeper-pin-detail-drawer"]')?.querySelector('.grid.border-y');const r=preview?.getBoundingClientRect();return {exists:Boolean(preview),ratio:r?r.width/r.height:0,height:r?.height??0,loaded:video?.readyState>=1,image:Boolean(image),name:video?.getAttribute('aria-label'),beforeFields:Boolean(preview&&primary&&(preview.compareDocumentPosition(primary)&Node.DOCUMENT_POSITION_FOLLOWING))}})()`);
  assert(media.exists&&media.loaded&&media.beforeFields&&!media.image&&media.name==='portrait-walkthrough.webm'&&media.height<=400&&Math.abs(media.ratio-3/4)<0.01, 'The first video takes priority and renders a portrait 3:4 surface above KV fields, capped at 400px: '+JSON.stringify(media));
  assert.equal(await evaluate(`document.querySelector('[data-slot="keeper-media-preview"] video').hasAttribute('autoplay')`), false, 'Attachment videos never autoplay');
  await evaluate(`document.querySelector('[data-slot="keeper-pin-detail-drawer"] [aria-label="Close drawer"]').click()`);
  await waitFor(`!document.querySelector('[data-slot="keeper-pin-detail-drawer"]')`, 'Close after preview check');
  await evaluate(`document.querySelector('[aria-label="Open pin: Interview prompts"]').click()`);
  await waitFor(`document.querySelector('[data-slot="keeper-pin-detail-drawer"] [data-slot="kv-field"]')`, 'Note pin drawer opens');
  assert.equal(await evaluate(`document.querySelector('[data-slot="keeper-media-preview"]')===null`), true, 'No image or video attachment means no preview surface');
  await evaluate(`document.querySelector('[data-slot="keeper-pin-detail-drawer"] [aria-label="Close drawer"]').click()`);
  await waitFor(`!document.querySelector('[data-slot="keeper-pin-detail-drawer"]')`, 'Close note drawer');
  await evaluate(`document.querySelector('[aria-label="Open pin: ARIA Authoring Practices"]').click()`);
  await waitFor(`document.querySelector('[data-slot="keeper-media-preview"][data-orientation="portrait"] img')?.naturalWidth > 0`, 'Portrait attachment switches to a 3:4 surface');
  const portrait = await evaluate(`(()=>{const r=document.querySelector('[data-slot="keeper-media-preview"]').getBoundingClientRect();return {ratio:r.width/r.height,height:r.height}})()`);
  assert(Math.abs(portrait.ratio-3/4)<0.01&&portrait.height<=400,'Portrait media uses 3:4 and stays at most 400px tall');
  assert.deepEqual([detailLayout.metadataBorder,detailLayout.secondary,detailLayout.attachmentCard,detailLayout.addIcon], [false,false,false,true], 'Metadata and attachments are flat Fincal-style sections without secondary text');
  assert.equal(await evaluate(`[...document.querySelectorAll('button')].some(b=>/Archive pin|Restore pin/.test(b.textContent)) || document.body.innerText.includes('StateArchived')`), false, 'Pin details have no archive state or actions');

  const chooseFiles = async (files) => {
    await evaluate(`(() => { const input = document.querySelector('[aria-label="Choose pin attachments"]'); const transfer = new DataTransfer(); for (const file of ${JSON.stringify(files)}) transfer.items.add(new File([file.contents], file.name, {type:file.kind})); Object.defineProperty(input, 'files', {configurable:true, value:transfer.files}); input.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  };
  await evaluate(`document.querySelector('[data-slot="keeper-pin-detail-drawer"] [aria-label="Close drawer"]').click()`);
  await waitFor(`!document.querySelector('[data-slot="keeper-pin-detail-drawer"]')`, 'Close portrait image drawer');
  await open('/boards/board-product/pins/pin-research', 1440, 1000);
  await waitFor(`document.querySelector('[data-slot="keeper-pin-detail-drawer"] [aria-label="Choose pin attachments"]')`, 'Reopen pin for attachment mutations');
  await pointerClick('[aria-label="Actions for portrait-walkthrough.webm"]');
  await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find(e=>e.textContent.trim()==='Delete').click()`);
  await waitFor(`document.querySelector('[data-slot="keeper-media-preview"] img')?.naturalWidth > 0`, 'The first image is used after all videos are removed');
  const image = await evaluate(`(()=>{const p=document.querySelector('[data-slot="keeper-media-preview"]');const r=p.getBoundingClientRect();return {ratio:r.width/r.height,height:r.height,orientation:p.dataset.orientation}})()`);
  assert(image.orientation==='landscape'&&image.height<=400&&Math.abs(image.ratio-4/3)<0.01, 'The first image uses 4:3 when no video exists');

  await chooseFiles([
    { name: 'browser-first.txt', contents: 'Browser first', kind: 'text/plain' },
    { name: 'browser-second.pdf', contents: 'Browser second', kind: 'application/pdf' },
  ]);
  await waitFor(`document.body.innerText.includes('browser-first.txt') && document.body.innerText.includes('browser-second.pdf') && document.querySelectorAll('[data-slot="attachments"] > li').length === 5`, 'Multiple selected files are attached to the pin');
  await evaluate(`[...document.querySelectorAll('[data-slot="attachments"] > li button')].find(button=>button.textContent.trim()==='browser-first.txt').click()`);
  await waitFor(`window.lastOpenedPinAttachment === 'browser-first.txt'`, 'Pin attachment open completes');
  await pointerClick('[aria-label="Actions for browser-first.txt"]');
  await waitFor(`document.querySelector('[role="menu"]')`, 'Pin attachment actions');
  assert.equal(await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].some(e=>e.textContent.trim()==='Delete')`), true, 'A pin attachment can be removed');
  await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find(e=>e.textContent.trim()==='Delete').click()`);
  await waitFor(`!document.body.innerText.includes('browser-first.txt') && document.body.innerText.includes('browser-second.pdf')`, 'Only the selected pin attachment is removed');

  await open('/bookmarks/bookmark-storybook', 1440, 1000);
  await waitFor(`document.body.innerText.includes('Private bookmark')`, 'Bookmark details after pin attachment edits');
  assert.equal(await evaluate(`document.querySelector('[aria-label="Choose pin attachments"]') === null && document.querySelector('[aria-label="Attachments"]') === null && document.querySelector('[data-slot="attachments"]') === null && !document.body.innerText.includes('browser-second.pdf')`), true, 'Bookmark details and data remain attachment-free');
  await open("/boards/board-product", 1440, 1000);
  await pointerClick('[aria-label="Board menu"]');
  await waitFor(`document.querySelector('[role="menu"]')`, 'Board menu opens');
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].map(e=>e.textContent.trim())`), ['Edit','Members']);
  await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find(e=>e.textContent.trim()==='Edit').click()`);
  await waitFor(`[...document.querySelectorAll('[role="dialog"]')].some(e=>e.getAttribute('aria-labelledby') && document.getElementById(e.getAttribute('aria-labelledby'))?.textContent==='Edit board')`, 'Edit board dialog opens');
  await evaluate(`document.querySelector('[aria-label="Choose board icon"]').click()`);
  await waitFor(`document.querySelector('[data-slot="emoji-picker"] [data-emoji]')`, 'Shared Blocks emoji picker loads');
  await evaluate(`[...document.querySelectorAll('[data-slot="emoji-picker"] [data-emoji]')].find(e=>e.textContent.trim()==='🚀').click()`);
  await waitFor(`document.querySelector('[aria-label="Choose board icon"]')?.textContent.includes('🚀') && !document.querySelector('[data-slot="emoji-picker"]')`, 'Emoji selection updates the board icon');
  await fill('Board name', 'Product research');
  await evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find(b=>b.textContent.trim()==='Save changes').click()`);
  await waitFor(`document.querySelector('[data-slot="page-header"] h2')?.textContent.includes('🚀') && document.querySelector('[data-slot="page-header"] h2')?.textContent.includes('Product research') && document.querySelector('[role="dialog"]') === null`, 'Board name and emoji save through the adapter');
  await pointerClick('[aria-label="Board menu"]');
  await waitFor(`document.querySelector('[role="menu"]')`, 'Board menu reopens');
  await evaluate(`[...document.querySelectorAll('[role="menuitem"]')].find(b=>b.textContent.includes('Members')).click()`);
  await waitFor(`document.querySelector('[role="dialog"][aria-label="People & ownership"]')`, 'Members open in a side drawer');
  assert.equal(await evaluate(`document.querySelector('[data-slot="drawer"][data-side="right"]') !== null`), true, 'Membership uses a right Drawer');
  await checkAxe('Members side drawer');
  await evaluate(`document.querySelector('[role="dialog"][aria-label="People & ownership"] [aria-label="Close drawer"]').click()`);
  await waitFor(`document.querySelector('[role="dialog"][aria-label="People & ownership"]') === null`, 'Members drawer closes');
  await evaluate(`[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')==='Add pin')?.click()`);
  await waitFor(`document.body.innerText.includes('Save to Keeper')`, 'Global Add FAB opens Quick Add');
  assert.equal(await evaluate(`document.querySelector('[role="dialog"]')?.textContent.includes('Board pin')`), true, 'Board Quick Add has pin destination available');
  assert.equal(await evaluate(`[...document.querySelectorAll('button')].some(b=>b.getAttribute('aria-pressed')==='true' && b.textContent.includes('Board pin')) || [...document.querySelectorAll('[role="dialog"] button')].some(b=>b.textContent.trim()==='Save pin')`), true, 'Board context selects pin creation');
  await evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find(b=>b.textContent.trim()==='Cancel')?.click()`);

  await open("/boards/board-product?section=section-research&tag=design&kind=link&archived=1", 1440, 1000);
  await waitFor(`document.querySelector('[data-slot="keeper-pin-card"] button')`, 'automatic pin rows');
  assert.equal(await evaluate(`document.querySelector('[aria-label="Search this board"]') === null`), true, 'Board-local search is removed');
  assert.equal(await evaluate(`[...document.querySelectorAll('button,[role="combobox"]')].some(e=>/^Filter by (section|tag|pin kind)$/.test(e.getAttribute('aria-label'))) || [...document.querySelectorAll('button')].some(b=>b.textContent.includes('Clear filters'))`), false, 'Board filter controls are removed');
  assert.equal(await evaluate(`[...document.querySelectorAll('button')].some(b=>/Archived pins|View active/.test(b.textContent))`), false, 'Boards have no archived-pin view');
  assert.equal(await evaluate(`document.body.innerText.includes('3 active pins · newest first · shared with explicit members')`), false, 'Board subtitle is removed');
  assert.equal(await evaluate(`document.body.innerText.includes('A shared reading list for our next product cycle.')`), false, 'Board description is removed');
  assert.equal(await evaluate(`document.querySelectorAll('[data-slot="keeper-pin-card"]').length`), 1, 'The selected section filters pins');
  assert.equal(await evaluate(`[...document.querySelectorAll('[role="group"][aria-label="Pin sections"] button')].find(e=>e.textContent==='Research')?.getAttribute('aria-pressed')`), 'true', 'Section badge has a selected state');
  assert.deepEqual(await evaluate(`[...document.querySelectorAll('[role="group"][aria-label="Pin sections"] button')].map(e=>e.textContent.trim())`), ['All','Research','Reference',''], 'Section badges and the plus badge are shown');
  await evaluate(`[...document.querySelectorAll('[role="group"][aria-label="Pin sections"] button')].find(e=>e.textContent==='All').click()`);
  await waitFor(`document.querySelectorAll('[data-slot="keeper-pin-card"]').length === 3`, 'All badge restores all pins');
  await evaluate(`document.querySelector('[aria-label="Add section"]').click()`);
  await waitFor(`document.querySelector('[role="dialog"]')`, 'Plus badge opens the add-section dialog');
  await evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find(b=>b.textContent.trim()==='Cancel').click()`);
  await evaluate(`document.querySelector('[aria-label="Add section"]').click()`);
  await fill('Section name', 'Inbox');
  await evaluate(`[...document.querySelectorAll('[role="dialog"] button')].find(b=>b.textContent.trim()==='Add section').click()`);
  await waitFor(`[...document.querySelectorAll('[role="group"][aria-label="Pin sections"] button')].some(b=>b.textContent==='Inbox')`, 'A new section appears as a badge');
  assert.equal(await evaluate(`document.body.innerText.includes('All pins') || document.body.innerText.includes('pins · newest created first') || document.body.innerText.includes('Newest pins first. Edits do not change their position.')`), false, 'Pin-list labels and ordering explanation are removed');
  await evaluate(`(()=>{const e=document.querySelector('input[aria-label="Search Keeper"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'Storybook');e.dispatchEvent(new Event('input',{bubbles:true}));e.focus();})()`);
  await waitFor(`[...document.querySelectorAll('[aria-label="Global search results"] button')].some(e=>e.textContent.includes('Bookmark'))`, 'Desktop global search covers bookmarks');
  await evaluate(`[...document.querySelectorAll('[aria-label="Global search results"] button')].find(e=>e.textContent.includes('Storybook documentation')).click()`);
  await waitFor(`document.body.innerText.includes('Private bookmark')`, 'Global result opens the bookmark');
  await open('/boards/board-product',390,844);
  await waitFor(`document.querySelector('button[aria-label="Search Keeper"]')`, 'Mobile search icon');
  assert.equal(await evaluate(`document.querySelector('input[aria-label="Search Keeper"]') === null`), true, 'Mobile header has only a search icon');
  await evaluate(`document.querySelector('button[aria-label="Search Keeper"]').click()`);
  await waitFor(`document.querySelector('[role="dialog"] input[aria-label="Search Keeper"]')`, 'Mobile search opens a dialog');
  await evaluate(`(()=>{const e=document.querySelector('[role="dialog"] input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'Interview');e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await waitFor(`[...document.querySelectorAll('[aria-label="Global search results"] button')].some(e=>e.textContent.includes('Interview prompts'))`, 'Mobile dialog searches all pins');
  await evaluate(`[...document.querySelectorAll('[aria-label="Global search results"] button')].find(e=>e.textContent.includes('Interview prompts')).click()`);
  await waitFor(`document.body.innerText.includes('Interview prompts')`, 'Mobile search result opens its pin');

  await open("/boards/board-product", 1440, 1000);
  await waitFor(`document.querySelector('[data-slot="keeper-pin-card"] button')`, 'automatic pin rows');
  const titles = () => `[...document.querySelectorAll('[data-slot="keeper-pin-card"] [data-slot="keeper-pin-title"]')].map(row => row.textContent || '')`;
  const before = await evaluate(titles());
  assert.deepEqual(before, ["Interview prompts", "Design systems, from foundations to governance", "ARIA Authoring Practices"], 'Pins are newest first');
  await waitFor(`document.querySelectorAll('[data-slot="keeper-pin-favicon"]').length >= 2`, 'Stored favicons are loaded');
  await waitFor(`document.querySelector('[data-slot="keeper-pin-preview"] img')?.naturalWidth > 0`, 'An image attachment fills the pin preview surface');
  const pinCards = await evaluate(`[...document.querySelectorAll('[data-slot="keeper-pin-card"]')].map(card=>{const surface=card.querySelector('[data-slot="keeper-pin-preview"]').getBoundingClientRect();return {ratio:surface.width/surface.height,hasTags:Boolean(card.querySelector('[aria-label="Tags"]')),title:card.querySelector('[data-slot="keeper-pin-title"]').textContent,description:card.querySelector('[data-slot="keeper-pin-description"]').textContent,clamp:getComputedStyle(card.querySelector('[data-slot="keeper-pin-description"]')).webkitLineClamp,date:card.textContent.includes('Added '),placeholder:Boolean(card.querySelector('[data-slot="keeper-pin-preview"] .typ-caption')),favicon:Boolean(card.querySelector('[data-slot="keeper-pin-favicon"]'))}})`);
  assert(pinCards.every(card => Math.abs(card.ratio - 4 / 3) < 0.01 && !card.hasTags && card.title && card.description && card.clamp === '2' && card.date), 'Every pin item is a 4:3 preview, title, truncated description and date, without tags');
  assert(pinCards.filter(card=>card.favicon).length >= 2, 'Link pin cards show their stored favicon');
  assert(pinCards.some(card=>card.placeholder) && !pinCards.every(card=>card.placeholder), 'Only pins with an image attachment show a photographic surface; others get a neutral placeholder');
  const manual = await evaluate(`({
    arrows: [...document.querySelectorAll('button[aria-label]')].filter(b => /^Move .* (earlier|later)$/.test(b.getAttribute('aria-label'))).length,
    draggable: [...document.querySelectorAll('[data-slot="keeper-pin-card"]')].filter(row => row.draggable || row.querySelector('[draggable="true"]')).length
  })`);
  assert.deepEqual(manual, { arrows: 0, draggable: 0 }, 'No pin reorder controls remain');
  console.log("Quick add keyboard flow and automatic newest-first pin order passed.");
  console.log(`Chromium + axe passed ${routes.length} routes at 1440px and 390px; no horizontal overflow or runtime exceptions.`);
} finally {
  socket?.close();
  chrome.kill("SIGTERM");
  await new Promise((resolve) => { if (chrome.exitCode !== null || chrome.signalCode) resolve(); else chrome.once("exit", resolve); });
  await server.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
}
