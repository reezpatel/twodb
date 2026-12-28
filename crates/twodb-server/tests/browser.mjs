// Drives a real browser over its debugging port, without a library. Used by hub.mjs and engage.mjs.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

/**
 * What an eye would see at once: text that is cut off without dots, lies on other text, or can hardly be read.
 * Runs in the page. `box` is what is on top.
 */
export function looks(box) {
  const out = [];
  const canvas = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  const rgba = (color) => {
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = color;
    canvas.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = ([r, g, b, a], [x, y, z]) => [r * a + x * (1 - a), g * a + y * (1 - a), b * a + z * (1 - a)];
  const light = (c) => {
    const [r, g, b] = c.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const behind = (e) => {
    const all = [];
    for (let p = e; p; p = p.parentElement) {
      const c = rgba(getComputedStyle(p).backgroundColor);
      if (c[3]) all.push(c);
      if (c[3] === 1) break;
    }
    return all.reduceRight((under, c) => over(c, under), [255, 255, 255]);
  };
  const texts = [];
  const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const [n, e] = [walk.currentNode, walk.currentNode.parentElement];
    const text = n.data.trim();
    if (!text || e.closest("script, style, .sr-only, [data-slot=toaster], [inert]") || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) {
      let [l, t, right, b] = [r.left, r.top, r.right, r.bottom];
      let cut = "";
      for (let p = e; p && p !== document.body; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (s.overflowX === "visible" && s.overflowY === "visible") continue;
        const q = p.getBoundingClientRect();
        const dots = s.textOverflow === "ellipsis" || s.webkitLineClamp !== "none";
        const scrolls = /auto|scroll/.test(s.overflowX + s.overflowY);
        if (!dots && !scrolls && !cut && b > q.top && t < q.bottom && (right > q.right + 2 || l < q.left - 2 || b > q.bottom + 4 || t < q.top - 4)) cut = p.dataset.slot ?? p.className.toString().slice(0, 40);
        [l, t, right, b] = [Math.max(l, q.left), Math.max(t, q.top), Math.min(right, q.right), Math.min(b, q.bottom)];
      }
      if (right - l < 2 || b - t < 4 || b < 0 || t > innerHeight) continue;
      if (cut) out.push(`"${text.slice(0, 40)}" is cut off by ${cut}, in ${e.outerHTML.slice(0, 120)}`);
      if (right > innerWidth + 1 || l < -1) out.push(`"${text.slice(0, 40)}" sticks out`);
      texts.push({ text, e, l, t, right, b });
      const s = getComputedStyle(e);
      // Its letters are filled by the background, such as the step that an agent is at.
      if (s.backgroundClip === "text") continue;
      const back = behind(e);
      const [x, y] = [light(over(rgba(s.color), back)), light(back)].sort((a, b) => b - a);
      const ratio = (x + 0.05) / (y + 0.05);
      const large = parseFloat(s.fontSize) >= 18;
      if (ratio < (large ? 3 : 4.5) && !e.closest("[disabled], [aria-disabled=true], [aria-hidden=true]")) out.push(`"${text.slice(0, 40)}" can hardly be read (${ratio.toFixed(1)})`);
    }
  }
  for (let i = 0; i < texts.length; i++)
    for (let j = i + 1; j < texts.length; j++) {
      const [a, b] = [texts[i], texts[j]];
      if (a.e === b.e) continue;
      // A list that is open lies on what is behind it.
      if (a.e.closest("[role=listbox]") !== b.e.closest("[role=listbox]")) continue;
      const [w, h] = [Math.min(a.right, b.right) - Math.max(a.l, b.l), Math.min(a.b, b.b) - Math.max(a.t, b.t)];
      if (w > 2 && h > 5) out.push(`"${a.text.slice(0, 30)}" lies on "${b.text.slice(0, 30)}"`);
    }
  // A finger needs some room.
  if (innerWidth < 500)
    for (const e of box.querySelectorAll("button, [role=switch], [role=checkbox]")) {
      const r = e.getBoundingClientRect();
      if (e.checkVisibility({ opacityProperty: true }) && !e.closest("[inert]") && r.width && r.bottom > 0 && r.top < innerHeight && (r.width < 16 || r.height < 16)) out.push(`${e.getAttribute("aria-label") ?? e.textContent} is too small to touch`);
    }
  return [...new Set(out)];
}

/** Runs `test` with everything it needs, and ends the program with 0 if nothing went wrong. */
export async function browser(test, { width = 1280, strict = false, args = [] } = {}) {
  const { CHROMIUM, URL_START, CONTROL, FOLDER, PICTURES } = process.env;
  const chrome = spawn(CHROMIUM, ["--headless=new", "--no-sandbox", "--disable-gpu", `--window-size=${width},900`, "--remote-debugging-port=0", "--user-data-dir=" + FOLDER, ...args, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const end = (code) => {
    chrome.on("exit", () => process.exit(code));
    chrome.kill();
  };
  const problems = [];
  try {
    const port = await new Promise((ok, no) => {
      let text = "";
      chrome.stderr.on("data", (d) => ((text += d), text.match(/127\.0\.0\.1:(\d+)/) && ok(text.match(/127\.0\.0\.1:(\d+)/)[1])));
      chrome.on("exit", () => no(new Error("the browser does not start: " + text)));
    });
    const connect = async (page) => {
      const ws = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise((ok) => (ws.onopen = ok));
      let last = 0;
      const waiting = new Map();
      const asked = [];
      const heard = new Map();
      /** What the browser tells by itself. */
      const on = (event, tell) => heard.set(event, tell);
      ws.onmessage = ({ data }) => {
        const m = JSON.parse(data);
        if (m.id) waiting.get(m.id)(m);
        heard.get(m.method)?.(m.params);
        // "Leave this page?" The page stands still until somebody answers.
        if (m.method === "Page.javascriptDialogOpening") asked.push(m.params.type), cdp("Page.handleJavaScriptDialog", { accept: true });
        if (m.method === "Runtime.exceptionThrown") problems.push(m.params.exceptionDetails.exception?.description);
        if (m.method === "Log.entryAdded" && m.params.entry.source === "security") problems.push(m.params.entry.text);
      };
      const cdp = (method, params = {}, sessionId) =>
        new Promise((ok, no) => {
          // Rather an error than waiting for ever.
          const late = setTimeout(() => no(new Error(`the browser does not answer to ${method}`)), 90_000);
          waiting.set(++last, (m) => (clearTimeout(late), m.error ? no(new Error(method + ": " + m.error.message)) : ok(m.result)));
          ws.send(JSON.stringify({ id: last, method, params, sessionId }));
        });
      const run = async (expression) => {
        const { result, exceptionDetails: e } = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true });
        if (e) throw new Error(`${e.exception?.description ?? e.text} in ${expression.slice(0, 200)}`);
        return result.value;
      };
      const until = async (what, expression) => {
        for (let i = 0; i < 240; i++) {
          if (await run(expression).catch(() => false)) return;
          await new Promise((ok) => setTimeout(ok, 50));
        }
        throw new Error(what + " did not happen. The page says: " + (await run(`[...document.querySelectorAll("[role=dialog], [data-slot=work-panel], [data-slot=toaster]")].map((d) => d.innerText).join("\\n--\\n") + "\\n==\\n" + document.body.innerText.slice(0, 1500)`)));
      };
      const see = (text) => until(`"${text}"`, `document.body.innerText.includes(${JSON.stringify(text)})`);
      const gone = (text) => until(`"${text}" going away`, `!document.body.innerText.includes(${JSON.stringify(text)})`);
      // The topmost dialog, if there is one.
      const find = `(() => {
        window.where = () => [...document.querySelectorAll('[role=dialog],[role=menu]')].filter((d) => d.dataset.state !== "closed").pop() ?? document.body;
        window.named = (what, text) => [...where().querySelectorAll(what)].find((b) => (b.getAttribute("aria-label") ?? b.textContent).trim() === text && !b.disabled);
        // A list by what it shows, or by its name.
        window.shown = (text) => [...where().querySelectorAll("[role=combobox]")].find((b) => (b.textContent.trim() === text || b.getAttribute("aria-label") === text) && !b.disabled);
      })();`;
      const press = async (text, what = "button, a, [role=menuitem]") => {
        await until(`a button "${text}"`, `${find} !!named(${JSON.stringify(what)}, ${JSON.stringify(text)})`);
        // A click by a script also reaches what nobody can see.
        await until(`"${text}" being visible`, `${find} (() => { const b = named(${JSON.stringify(what)}, ${JSON.stringify(text)}); return !!b && !b.closest("[inert]") && b.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && b.getBoundingClientRect().width > 0; })()`);
        // Menus open when the pointer goes down.
        await run(`(() => { ${find} const b = named(${JSON.stringify(what)}, ${JSON.stringify(text)}); b.scrollIntoView({ block: "center" });
          if (b.getAttribute("aria-haspopup") === "menu") b.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, ctrlKey: false })); else b.click(); })()`);
      };
      const type = async (label, text) => {
        const field = `(() => { ${find} const l = [...where().querySelectorAll("label")].find((l) => l.textContent.startsWith(${JSON.stringify(label)})); return l && document.getElementById(l.htmlFor); })()`;
        await until(`a field "${label}"`, `!!${field}`);
        await run(`(() => { const f = ${field}; f.focus(); f.select(); })()`);
        await cdp("Input.insertText", { text });
      };
      const key = async (key) => {
        const code = { Enter: 13, Escape: 27, Home: 36, ArrowDown: 40 }[key];
        for (const type of ["rawKeyDown", "keyUp"]) await cdp("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: code });
      };
      // With the keyboard, as these lists do not open for a click made by a script.
      const choose = async (now, text, after = text) => {
        await until(`a list "${now}"`, `${find} (() => { const l = shown(${JSON.stringify(now)}); l?.focus(); return !!l; })()`);
        const at = `document.activeElement.role === "option"`;
        // A dialog that is just opening may take the focus back.
        for (let i = 0; i < 5 && !(await run(at)); i++) {
          await run(`(() => { ${find} shown(${JSON.stringify(now)})?.focus(); })()`);
          await key("Enter");
          await new Promise((ok) => setTimeout(ok, 200));
        }
        await until("the list opening", at);
        await key("Home"); // it opens at the one chosen now
        await new Promise((ok) => setTimeout(ok, 50));
        for (let i = 0; i < 60 && !(await run(`${at} && document.activeElement.textContent.trim() === ${JSON.stringify(text)}`)); i++) {
          await key("ArrowDown");
          await new Promise((ok) => setTimeout(ok, 50));
        }
        await key("Enter");
        await until(`"${text}" being chosen`, `${find} !!shown(${JSON.stringify(after)})`);
      };
      const open = async (path) => {
        await run("window.old = true");
        await cdp("Page.navigate", { url: URL_START + path });
        await until("the page", "!window.old && document.readyState === 'complete' && !!document.querySelector('main')");
      };
      const at = (path) => until("the address " + path, `location.pathname === ${JSON.stringify(path)}`);
      const picture = async (name) => {
        await new Promise((ok) => setTimeout(ok, 300)); // until it stops moving
        // Nothing may be cut off, stick out, or lie on something else.
        let wrong = await run(`(() => {
          const out = [];
          if (document.documentElement.scrollWidth > innerWidth) out.push("the page is too wide");
          const box = [...document.querySelectorAll("[role=dialog], [role=menu]")].filter((d) => d.dataset.state !== "closed").pop() ?? document.querySelector("[data-mode=overlay]:not([inert])") ?? document.querySelector("[data-slot=work-panel]") ?? document.body;
          const all = [...box.querySelectorAll("button, input, a, [role=switch], [role=menuitem]")].filter((e) => e.checkVisibility({ visibilityProperty: true }) && !e.closest("[inert], [aria-hidden=true]"));
          for (const e of all) {
            const r = e.getBoundingClientRect();
            if (r.bottom < 0 || r.top > innerHeight || !r.width) continue;
            const name = e.getAttribute("aria-label") ?? e.textContent;
            // Beside the seen part of a canvas, which can be moved.
            const canvas = e.closest(".react-flow")?.getBoundingClientRect();
            if (canvas && (r.left < canvas.left || r.right > canvas.right || r.top < canvas.top || r.bottom > canvas.bottom)) continue;
            // Columns of a board and the days of a timeline are beside the page, and can be scrolled there.
            let slides = false;
            for (let p = e.parentElement; p && !slides; p = p.parentElement) slides = /auto|scroll/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth + 1;
            if (!slides && (r.left < 0 || r.right > innerWidth)) out.push(name + " sticks out");
            // One with only an icon can have a larger place to touch, which counts as its content.
            if (e.tagName === "BUTTON" && e.textContent && e.scrollWidth > e.clientWidth + 1 && !e.querySelector(".truncate")) out.push(name + " is cut off");
            const x = r.left + r.width / 2, y = r.top + r.height / 2;
            // Scrolled away inside of something is fine.
            let hidden = false;
            for (let p = e.parentElement; p && !hidden; p = p.parentElement) {
              const s = getComputedStyle(p), q = p.getBoundingClientRect();
              hidden = (/auto|scroll/.test(s.overflowY) && (y < q.top + 1 || y > q.bottom - 1)) || (/auto|scroll/.test(s.overflowX) && (x < q.left + 1 || x > q.right - 1));
            }
            if (hidden) continue;
            // It is enough if a part of it can be reached, such as the number of a day above its events.
            const tops = [y, r.top + 8, r.bottom - 8].filter((y) => y > 0 && y < innerHeight).map((y) => document.elementFromPoint(x, y));
            const top = tops[0];
            if (top && tops.every((t) => t && !e.contains(t) && !t.contains(e) && !t.closest("[data-slot=toaster], [role=listbox]"))) out.push(name + " is covered by " + (top.dataset.slot ?? top.tagName));
          }
          ${strict ? `out.push(...(${looks})(box));` : ""}
          return out.join("; ");
        })()`);
        // Names for people who cannot see it.
        if (strict) {
          const { nodes } = await cdp("Accessibility.getFullAXTree");
          const roles = ["button", "link", "textbox", "searchbox", "combobox", "checkbox", "switch", "dialog", "menuitem", "option", "tab", "listbox", "menu", "spinbutton", "image", "img", "Iframe", "progressbar"];
          const without = nodes.filter((n) => !n.ignored && roles.includes(n.role?.value) && !n.name?.value?.trim());
          for (const n of without) {
            const { node } = await cdp("DOM.describeNode", { backendNodeId: n.backendDOMNodeId }).catch(() => ({}));
            wrong = [wrong, `a ${n.role.value} without a name: ${node?.localName} ${(node?.attributes ?? []).join(" ").slice(0, 160)}`].filter(Boolean).join("; ");
          }
        }
        if (PICTURES) {
          mkdirSync(PICTURES, { recursive: true });
          writeFileSync(`${PICTURES}/${name}.png`, Buffer.from((await cdp("Page.captureScreenshot")).data, "base64"));
        }
        if (wrong && process.env.GO_ON) console.error("LOOKS " + name + ": " + wrong.split("; ").join("\n   "));
        else if (wrong) throw new Error(name + ": " + wrong);
      };
      const copied = () => run(`${find} where().querySelector("pre").textContent`);
      const control = async (what) => (await fetch(CONTROL + what, { method: "POST" })).text();
      const rpc = async (key, method) => (await (await fetch(URL_START + "/api/rpc", { method: "POST", headers: { authorization: "Bearer " + key }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method }) })).json());

      await cdp("Runtime.enable");
      await cdp("Log.enable");
      await cdp("Page.enable");
      // To find what only works on a fast computer: SLOWER=6 is a sixth of the speed.
      if (process.env.SLOWER) await cdp("Emulation.setCPUThrottlingRate", { rate: Number(process.env.SLOWER) });
      await cdp("DOM.enable");
      /** As large as a phone, or as before. */
      const size = async (w = width, h = 900) => cdp("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: w < 500 });
      const dark = (on) => cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: on ? "dark" : "light" }] });
      await cdp("WebAuthn.enable");
      const options = { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true };
      await cdp("WebAuthn.addVirtualAuthenticator", { options });

      /** All windows, and an expression in one of them. */
      const pages = async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter((p) => p.type === "page");
      const runIn = async (page, expression) => {
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((ok) => (ws.onopen = ok));
        const reply = new Promise((ok) => (ws.onmessage = ({ data }) => ok(JSON.parse(data).result.result.value)));
        ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, returnByValue: true } }));
        return reply.finally(() => ws.close());
      };

      /** Closes another window; until then, this one is behind it and is not drawn. */
      const shut = async (page) => {
        await fetch(`http://127.0.0.1:${port}/json/close/${page.id}`);
        await cdp("Page.bringToFront");
      };

      return { size, dark, port, pages, runIn, shut, find, cdp, run, until, see, gone, press, type, key, choose, open, at, picture, copied, control, rpc, problems, asked, on };
    };
    const list = async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter((p) => p.type === "page");
    /** Somebody else: a window with cookies of its own. */
    const another = async () => {
      const ws = new WebSocket((await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl);
      await new Promise((ok) => (ws.onopen = ok));
      let last = 0;
      const ask = (method, params = {}) =>
        new Promise((ok, no) => {
          const id = ++last;
          const heard = ({ data }) => {
            const m = JSON.parse(data);
            if (m.id !== id) return;
            ws.removeEventListener("message", heard);
            if (m.error) no(new Error(method + ": " + m.error.message));
            else ok(m.result);
          };
          ws.addEventListener("message", heard);
          ws.send(JSON.stringify({ id, method, params }));
        });
      const { browserContextId } = await ask("Target.createBrowserContext");
      const { targetId } = await ask("Target.createTarget", { url: "about:blank", browserContextId, newWindow: true });
      ws.close();
      return connect((await list()).find((p) => p.id === targetId));
    };
    // The page is in the list before it is really there. Without an address yet, it would never answer.
    const first = async () => {
      for (let i = 0; i < 200; i++) {
        const page = (await list()).find((p) => p.url);
        if (page) return page;
        await new Promise((ok) => setTimeout(ok, 50));
      }
      throw new Error("the browser shows no page");
    };
    await test({ ...(await connect(await first())), another });
    if (problems.length) throw new Error(problems.join("\n"));
    end(0);
  } catch (e) {
    console.error(e, problems.map((p) => String(p).slice(0, 200)));
    end(1);
  }
}
