// What the tests of Cord share. Everything is done with a real mouse and real keys, see tacktick_tools.mjs.
import { tools } from "./tacktick_tools.mjs";

export function cordTools(b) {
  const t = tools(b, "cord-workspace");
  const { js, run, until, wait, press, fill, keys, call, cdp, untilSame, URL_START } = t;
  // Also a window behind another one counts as being seen.
  const ready = () => cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
  const field = `document.querySelector("[data-pane=main] textarea, [data-pane=side] textarea")`;
  /** The last bubble with this text. Its own text counts first, as a quote may say the same. */
  const bubble = (text, pane = "main") =>
    `(() => { const all = [...document.querySelectorAll('[data-pane=${pane}] [data-slot=chat-message]')]; return all.findLast((m) => m.querySelector("[data-slot=chat-message-caption] [data-slot=markdown]")?.innerText.includes(${js(text)})) ?? all.findLast((m) => m.innerText.includes(${js(text)})); })()`;
  /** The texts of all messages that are drawn, from old to new. */
  const texts = (pane = "main") => run(`[...document.querySelectorAll('[data-pane=${pane}] [data-slot=chat-message]')].map((m) => m.querySelector("[data-slot=markdown]")?.innerText ?? m.querySelector("[data-slot=chat-message-bubble]").innerText.split("\\n")[0])`);
  const sees = (text, pane) => until(`the message "${text}"`, bubble(text, pane));
  /** `Sent`, `Read` .. of a message. */
  const ticks = (text, pane) => run(`${bubble(text, pane)}?.querySelector("[data-slot=sent-ticks]")?.getAttribute("aria-label")`);
  const isRead = (text, state = "Read") => untilSame(`the ticks of "${text}"`, () => ticks(text), state);
  const row = (title) => `[...document.querySelectorAll("[data-slot=chat-row]")].find((r) => r.innerText.includes(${js(title)}))`;
  const openChat = async (title) => {
    await t.click(`the chat ${title}`, `${row(title)}?.querySelector("a")`);
    await until(`the chat with ${title}`, `[...document.querySelectorAll("h1, h2")].some((h) => h.textContent.trim() === ${js(title)}) && !!${field}`);
  };
  const write = async (text, { pane = "main", send = true } = {}) => {
    const f = `document.querySelector("[data-pane=${pane}] textarea")`;
    await until("the field to write", f);
    await run(`${f}.focus()`);
    await cdp("Input.insertText", { text });
    if (send) await keys("Enter");
  };
  const point = (expression) => run(`(() => { const e = ${expression}; if (!e) return; e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  /** One of the buttons that are there while the mouse is on a message. Without scrolling, as then the mouse would be on another one. */
  const tool = async (text, name, pane) => {
    await until(`the message "${text}"`, bubble(text, pane));
    const button = `${bubble(text, pane)}?.querySelector('[data-slot=message-tools] [aria-label=${js(name)}]')`;
    for (let i = 0; i < 40; i++) {
      const at = await point(`${bubble(text, pane)}.querySelector("[data-slot=chat-message-bubble]")`);
      await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x - 3, y: at.y });
      await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
      await wait(80);
      const on = await run(`(() => { const e = ${button}; if (!e) return; const r = e.getBoundingClientRect(); const [x, y] = [r.left + r.width / 2, r.top + r.height / 2]; return e.contains(document.elementFromPoint(x, y)) ? { x, y } : undefined; })()`);
      if (on) return t.clickAt(on);
    }
    throw new Error(`${name} of "${text}" cannot be pressed: ${await run(`(() => { const m = ${bubble(text, pane)}; const r = m.getBoundingClientRect(); const b = ${button}?.getBoundingClientRect(); const e = b && document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return JSON.stringify([m.matches(":hover"), !!m.querySelector("[data-slot=message-tools]"), r.top, r.height, b && b.top, e?.outerHTML.slice(0, 200)]); })()`)}`);
  };
  /** From the menu of a message. */
  const menu = async (text, name, pane) => {
    await tool(text, "More", pane);
    await until("the menu", `!!document.querySelector("[role=menu]")`);
    if (name) await press(name, "[role=menuitem]");
  };
  const chatMenu = async (title, name) => {
    // A row may just be moving to its new place.
    for (let i = 0; i < 40; i++) {
      await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...(await point(row(title))) });
      await wait(60);
      if (await run(`!!byName("button", ${js("Options for " + title)})`)) break;
    }
    await press(`Options for ${title}`);
    await until("the menu", `!!document.querySelector("[role=menu]")`);
    if (name) await press(name, "[role=menuitem]");
  };
  /** Files as if they were pasted. Each is `[name, kind, base64]`. */
  const paste = (files, pane = "main") =>
    run(`(() => { const d = new DataTransfer(); for (const [name, kind, data] of ${js(files)}) d.items.add(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], name, { type: kind })); document.querySelector("[data-pane=${pane}] textarea").dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); })()`);
  /** A picture made by the browser itself, as base64. */
  const drawn = (width = 640, height = 400, color = "#0a7") =>
    run(`(() => { const c = Object.assign(document.createElement("canvas"), { width: ${width}, height: ${height} }); const x = c.getContext("2d"); x.fillStyle = ${js(color)}; x.fillRect(0, 0, ${width}, ${height}); x.fillStyle = "#fff"; x.fillRect(${width / 4}, ${height / 4}, ${width / 3}, ${height / 3}); return c.toDataURL("image/png").split(",")[1]; })()`);
  /** The network goes away, and comes back. */
  const offline = async (on) => {
    await cdp("Network.enable");
    await cdp("Network.emulateNetworkConditions", { offline: on, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  };
  /** One of the main places: at the left, or below on a phone. Their names also say how much is new there. */
  const goTo = (name) => t.click(name, `[...document.querySelectorAll('nav[aria-label="Main places"] button')].find((e) => nameOf(e).split(",")[0] === ${js(name)})`);
  return { ...t, goTo, ready, bubble, texts, sees, ticks, isRead, row, openChat, write, tool, menu, chatMenu, paste, drawn, offline, point, field };
}

/** A computer with a mouse, which a server without a screen does not have, and a camera and a microphone that the browser makes up. */
export const LIKE_A_COMPUTER = {
  args: ["--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
};

/** Asha, who made the server, and Ben, who came by an invite, each with the hub open. Both are in the same workspace. */
export async function two(b) {
  const asha = cordTools(b);
  await asha.ready();
  await asha.signUp();
  const me = await asha.call("kernel.me");
  const { code } = await asha.call("kernel.invite.create", {});
  const window = await b.another();
  const ben = cordTools(window);
  await ben.ready();
  await window.open("/sign-in#invite=" + code);
  await window.see("Join");
  await window.type("Your name", "Ben Okri");
  await window.press("Create account with a passkey");
  await window.until("Ben in the workspace", `location.pathname !== "/sign-in"`);
  await window.see("workspace");
  const at = `/cord?workspace=${me.workspace}`;
  await window.open(at);
  await window.see("Chats");
  await b.open(at);
  await b.see("Chats");
  // For `call`, which asks the workspace that was chosen last.
  for (const w of [asha, ben]) await w.run(`localStorage.setItem("cord-workspace", ${asha.js(me.workspace)})`);
  return { asha, ben, workspace: me.workspace, at, users: { asha: me.user, ben: (await ben.call("kernel.me")).user } };
}
