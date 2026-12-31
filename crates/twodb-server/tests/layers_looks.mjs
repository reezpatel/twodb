// Every screen of Layers, wide and on a phone, light and dark, and every type of diagram in a browser. Started by layers.rs.
import { browser } from "./browser.mjs";
import { FLOW, layersTools } from "./layers_tools.mjs";

await browser(async (b) => {
  const t = layersTools(b);
  const { run, until, see, press, click, same, call, keys, wait, size, dark, look, draw, open, titles, has, clickPart, tab } = t;
  await t.signUp();
  await open("/layers");
  await see("No board yet");
  await look("layers-empty");

  const long = "A very long name of a board that does not fit into one line of any phone, Donaudampfschifffahrtsgesellschaft";
  const shop = (await call("layers.board.create", { name: "Shop" })).id;
  const other = (await call("layers.board.create", { name: long })).id;
  await draw(shop, "checkout", { kind: "architecture", title: "Checkout", label: "First draft", text: "## How it pays\n\nThe **API** asks the bank.\n\n| Part | Owner |\n|---|---|\n| API | Payments |\n\n- one\n- two", data: FLOW });
  await draw(shop, "sizes", { kind: "bar", title: "How much is sold in all the shops together, by month and by country", data: (await call("layers.guide", { kind: "bar" })).detail.example });
  await call("layers.comment.add", { board: shop, key: "checkout", part: "api", text: "Add a cache here, and averylongwordwithoutanyspaces" + "andmore".repeat(12) });
  await call("layers.comment.add", { board: shop, text: "Lovely" });
  await call("layers.comment.finish", { id: (await call("layers.comment.list", { board: shop })).find((c) => c.text === "Lovely").id, text: "Thank you", agent: "Claude Code" });
  await draw(shop, "checkout", { request: "x", label: "Cache", data: { nodes: [{ key: "cache", name: "Cache" }], arrows: [{ from: "api", to: "cache" }] } });

  const all = async (how, phone) => {
    await open("/layers");
    await has("Shop", "main a");
    await look(`layers-${how}-boards`);
    if (phone) {
      await press("Show menu");
      await wait(300);
      await look(`layers-${how}-side`);
    }
    await open("/layers/settings");
    await has("Theme of the diagrams", "[role=combobox]");
    await look(`layers-${how}-settings`);
    await open(`/layers/b/${shop}`);
    await until("both diagrams", `document.querySelectorAll("[data-scene]").length === 2`);
    await wait(200);
    await look(`layers-${how}-board`);
    await press("More about Shop");
    await wait(200);
    await look(`layers-${how}-menu`);
    await keys("Escape");
    await press("Read the text of Checkout");
    await see("How it pays");
    await wait(300);
    await look(`layers-${how}-text`);
    await press("Close drawer", "[role=dialog] button");
    await until("the text is closed", `!document.querySelector("[role=dialog]")`);
    // On a phone the panel is closed at first, so nothing lies over the parts.
    if (!phone) await clickPart("Checkout", "api");
    else await press("Show all"), await clickPart("Checkout", "api");
    await until("the window of the part", `!!document.querySelector("[data-slot=scene-popup] textarea")`);
    await wait(300);
    await look(`layers-${how}-part`);
    await press("Close", "[data-slot=scene-popup] button");
    if (phone) await press("Chat, comments and changes");
    await tab("Comments");
    await see("Lovely");
    await look(`layers-${how}-comments`);
    await click("the resolved comment", `[...document.querySelectorAll("[data-slot=drawer] [data-resolved] button[aria-expanded]")][0]`);
    await see("Thank you");
    await look(`layers-${how}-comments-done`);
    await tab("Changes");
    await see("First draft");
    await look(`layers-${how}-changes`);
    await open(`/layers/b/${other}`);
    await see("Nothing here yet");
    await look(`layers-${how}-nothing`);
  };
  for (const [how, night] of [["light", false], ["dark", true]]) {
    await dark(night);
    await all(how, false);
    await size(390, 800);
    await all(`${how}-phone`, true);
    await size(1280, 900);
  }
  await dark(false);

  // Every type and variant on one board: all are there, no id is used twice, and the page stays fast.
  const guide = await call("layers.guide");
  const big = (await call("layers.board.create", { name: "Everything" })).id;
  const names = [];
  for (const { kind, form } of guide.types.flatMap((x) => (x.forms ?? [x]))) {
    const { detail } = await call("layers.guide", { kind, form: form || null });
    const title = [kind, form].filter(Boolean).join(" ");
    const { findings } = await draw(big, title.replaceAll(" ", "-").toLowerCase(), { kind, title, data: detail.example });
    if (findings.length) throw new Error(`${title}: ${JSON.stringify(findings)}`);
    names.push(title);
    await wait(200); // each `call` is three requests, and one person may do 50 a second
  }
  if (names.length < 72) throw new Error(`only ${names.length} types and variants`);
  // Somebody who asked too much.
  const refused = await run(`Promise.all(Array.from({ length: 450 }, () => fetch("/api/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "kernel.account", params: {} }) }).then((r) => r.status))).then((all) => all.filter((s) => s === 429).length)`);
  if (!refused) throw new Error("nothing was refused");
  // The hub does not ask again by itself, so wait until it may.
  await wait(8000);
  await open(`/layers/b/${big}`);
  await until("all diagrams", `document.querySelectorAll("[data-scene]").length === ${names.length}`);
  same("all titles", (await titles()).toSorted(), names.toSorted());
  same("ids that are there twice", await run(`(() => { const all = [...document.querySelectorAll("[data-slot=scene] [id]")].map((e) => e.id); return [...new Set(all.filter((x, i) => all.indexOf(x) !== i))].slice(0, 5); })()`), []);
  same("drawings without a size", await run(`[...document.querySelectorAll("[data-slot=scene] > svg")].filter((e) => !e.getBoundingClientRect().width).length`), 0);
  const ms = await run(`(async () => { const e = document.querySelector("[data-slot=scene-view] [role=region]"); const at = performance.now(); for (let i = 0; i < 30; i++) { e.dispatchEvent(new WheelEvent("wheel", { deltaY: i % 2 ? 40 : -40, bubbles: true, cancelable: true })); await new Promise((ok) => requestAnimationFrame(ok)); } return (performance.now() - at) / 30; })()`);
  console.log(`${names.length} diagrams on one board, ${ms.toFixed(1)} ms for each picture while moving`);
  await b.picture("layers-everything");
});

