// What the tests of Layers share, on top of the tools of Tacktick.
import { tools } from "./tacktick_tools.mjs";

export const FLOW = {
  nodes: [{ key: "web", name: "Website" }, { key: "api", name: "API" }, { key: "db", name: "Database" }],
  arrows: [{ from: "web", to: "api", label: "HTTPS" }, { from: "api", to: "db" }],
};

export function layersTools(b) {
  const t = tools(b, "layers-workspace");
  const { run, js, cdp, wait, call, until } = t;
  /** As an agent does it. */
  const draw = (board, key, more) => call("layers.diagram.put", { board, key, agent: "Claude Code", ...more });
  const scene = (title) => `[...document.querySelectorAll("[data-scene]")][[...document.querySelectorAll("[data-slot=scene-view] button[aria-pressed]")].findIndex((x) => x.textContent === ${js(title)})]`;
  const title = (name) => `[...document.querySelectorAll("[data-slot=scene-view] button[aria-pressed]")].find((x) => x.textContent === ${js(name)})`;
  const titles = () => run(`[...document.querySelectorAll("[data-slot=scene-view] button[aria-pressed]")].map((x) => x.textContent)`);
  const part = (name, key) => `(${scene(name)})?.querySelector('[data-part="${key}"]')`;
  const middle = (e) => run(`(() => { const r = (${e}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, width: r.width, height: r.height }; })()`);
  const mouse = (type, x, y, more = {}) => cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1, ...more });
  /** The part itself, which is an SVG group, so its first shape is hit. */
  const clickPart = async (name, key) => {
    await until(`the part ${key} of ${name}`, `!!${part(name, key)}`);
    await wait(150);
    const { x, y } = await middle(part(name, key));
    await t.clickAt({ x, y });
  };
  const pull = async (from, by) => {
    await mouse("mouseMoved", from.x, from.y, { button: "none" });
    await mouse("mousePressed", from.x, from.y, { buttons: 1 });
    for (let i = 1; i <= 8; i++) await mouse("mouseMoved", from.x + (by.x * i) / 8, from.y + (by.y * i) / 8, { buttons: 1 }), await wait(16);
    await mouse("mouseReleased", from.x + by.x, from.y + by.y);
  };
  const wheel = (at, deltaX, deltaY, modifiers = 0) => cdp("Input.dispatchMouseEvent", { type: "mouseWheel", x: at.x, y: at.y, deltaX, deltaY, modifiers });
  const zoom = () => run(`document.querySelector("output[aria-label=Size]").textContent`);
  const boardId = () => run(`location.pathname.match(/\\/b\\/([0-9A-Z]{26})/)[1]`);
  /** Beside the board; the number of open comments is part of the name. */
  const tab = (name) => t.click(name, `[...document.querySelectorAll('[aria-label="Beside the board"] button')].find((x) => x.textContent.startsWith("${name}"))`);
  return { ...t, tab, draw, scene, title, titles, part, middle, clickPart, pull, wheel, zoom, boardId };
}

