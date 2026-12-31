// What the tests of Engage share.
const { URL_START, SETUP } = process.env;

export function tools(b) {
  const { cdp, find, run, until, see, gone, press, type, open, at, picture, control } = b;
  const js = JSON.stringify;
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  // In whatever order the parts of an object come.
  const sorted = (x) => JSON.stringify(x, (_, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v));
  const same = (what, is, should) => {
    if (sorted(is) !== sorted(should)) throw new Error(`${what}: ${js(is)} instead of ${js(should)}`);
  };
  const state = async () => JSON.parse(await control("state"));

  // Presses real keys, as `Input.insertText` makes no key events.
  const keys = async (text, modifiers = 0) => {
    for (const key of [text].flat()) {
      const code = { Enter: 13, Escape: 27, Tab: 9, Backspace: 8 }[key];
      const more = code ? { windowsVirtualKeyCode: code, code: key } : { windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) };
      await cdp("Input.dispatchKeyEvent", { type: "keyDown", key, modifiers, ...(code && key !== "Enter" ? {} : { text: key === "Enter" ? "\r" : modifiers & 2 ? undefined : key }), ...more });
      await cdp("Input.dispatchKeyEvent", { type: "keyUp", key, modifiers, ...more });
      await wait(20);
    }
  };
  const click = async (expression) => {
    const p = await run(`(() => { const r = (${expression}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await clickAt(p.x, p.y);
  };
  const clickAt = async (x, y) => {
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await cdp("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", clickCount: 1 });
  };
  const row = (text) => `[...document.querySelectorAll("[data-slot=inbox-row]")].find((r) => r.textContent.includes(${js(text)}))`;
  const listed = (text) => until(`"${text}" in the list`, `!!${row(text)}`);
  /** Presses a line of the list. */
  const pick = async (text, exact = false) => {
    await listed(text);
    const target = exact
      ? `[...document.querySelectorAll("[data-slot=inbox-row]")].find((r) => r.querySelector("button")?.getAttribute("aria-label") === ${js(text)})`
      : row(text);
    await until(`the exact row "${text}"`, `!!${target}`);
    await run(`${target}.querySelector("button").click()`);
  };
  const unlisted = (text) => until(`"${text}" leaving the list`, `!${row(text)}`);
  // The frame of the mail that is open last.
  const frame = `[...document.querySelectorAll("iframe")].at(-1)`;
  const mail = `${frame}?.contentDocument`;
  const inMail = (what, expression) => until(what, `(() => { const d = ${mail}; return !!d?.body && (${expression}); })()`);
  const openMail = async (text) => {
    await listed(text);
    await run(`${row(text)}.querySelector("button").click()`);
    await until(`"${text}" being open`, `[...document.querySelectorAll("h2")].some((h) => h.textContent.includes(${js(text)}))`);
  };
  const editor = `document.querySelector("[data-slot=work-panel] [role=textbox][contenteditable=true]")`;
  const field = async (label, text) => {
    const f = `[...document.querySelectorAll("[data-slot=work-panel] input, [role=dialog] input")].find((x) => x.getAttribute("aria-label") === ${js(label)})`;
    await until(`a field "${label}"`, `!!(${f})`);
    await run(`(() => { const f = ${f}; f.focus(); f.select?.(); })()`);
    await cdp("Input.insertText", { text });
  };
  const draft = async (subject) => (await state()).drafts.find((d) => d.subject === subject);
  /** Opens a panel for a new mail. */
  const write = async () => {
    // The account switcher replaced the old compose icon. Compose remains a keyboard action.
    await keys("c");
    await until("the editor", `!!${editor}`);
  };
  /** Types into the text of the mail. */
  const say = async (text) => {
    await run(`${editor}.focus()`);
    await cdp("Input.insertText", { text });
  };
  const closed = () => until("the panel closing", `!document.querySelector("[data-slot=work-panel]")`);
  const signUp = async () => {
    await open("/");
    await type("Your name", "Root");
    await type("Setup code", SETUP);
    await press("Create account with a passkey");
    // The first page is the Home of the hub: a card for every app of the first workspace.
    await until("the first page", `location.pathname === "/" && document.body.innerText.includes("Everything in this workspace.")`);
  };
  return { ...b, pick, js, wait, same, state, keys, click, clickAt, row, listed, unlisted, frame, mail, inMail, openMail, editor, field, draft, write, say, closed, signUp, URL_START };
}
