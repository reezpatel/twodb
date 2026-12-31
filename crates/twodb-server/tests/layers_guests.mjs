// A board that somebody without an account sees with a secret link, and exporting. Started by layers.rs.
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { browser } from "./browser.mjs";
import { FLOW, layersTools } from "./layers_tools.mjs";

await browser(async (b) => {
  const t = layersTools(b);
  const { run, until, see, press, fill, same, untilSame, call, choose, has, hasNot, keys, wait, draw, titles, look, size, dark, open } = t;
  await t.signUp();
  await open("/layers");
  await see("No board yet");
  const board = (await call("layers.board.create", { name: "Shop" })).id;
  await draw(board, "checkout", { kind: "architecture", title: "Checkout", text: "## How it pays\n\nThe **API** asks the bank.", data: FLOW });
  await call("layers.comment.add", { board, text: "Only for us", key: "checkout" });
  await open(`/layers/b/${board}`);
  await untilSame("the diagram", titles, ["Checkout"]);

  // A link, which is shown once.
  const menu = async (who, item) => {
    await who.press("More about Shop");
    await who.press(item, "[role=menuitem]");
  };
  await menu(t, "Share with a link");
  await see("Share with a link");
  await fill("For whom", "Mia");
  await press("Make a link");
  await see("Copy it now");
  const address = await run(`byName("pre", "Link").textContent`);
  if (!/\/layers\/shared#[0-9A-Z]{26}\.[0-9a-f]{64}$/.test(address)) throw new Error("the link: " + address);
  await look("layers-share");
  await press("Close");

  // Somebody without an account. Everything the page asks for is written down.
  const window = await b.another();
  const mia = layersTools(window);
  const asked = [];
  window.on("Network.requestWillBeSent", (e) => asked.push(e.request));
  await window.cdp("Network.enable");
  await mia.open(address.slice(address.indexOf("/layers")));
  await mia.untilSame("the board", mia.titles, ["Checkout"]);
  await mia.see("Shop");
  await mia.press("Read the text of Checkout");
  await mia.see("How it pays");
  const says = await mia.run("document.body.innerText");
  for (const hidden of ["Only for us", "Asha", "Claude", "Comments", "Changes", "Share"]) if (says.includes(hidden)) throw new Error(`a guest sees "${hidden}"`);
  const secret = address.split(".").at(-1);
  if (asked.some((r) => r.url.includes(secret))) throw new Error("the secret was in an address");
  if (asked.some((r) => /\/api\/(rpc|ws)|sign-in/.test(r.url))) throw new Error("a guest asked for more: " + asked.map((r) => r.url).join(" "));
  await mia.press("Close drawer", "[role=dialog] button");
  await mia.until("the text is closed", `!document.querySelector("[role=dialog]")`);
  same("titles cannot be moved", await mia.run(`${mia.title("Checkout")}.title`), "Checkout");
  await mia.look("layers-guest");
  await mia.size(390, 800);
  await mia.dark(true);
  await mia.wait(300);
  await mia.press("Show all");
  await mia.wait(300);
  await mia.look("layers-guest-phone");
  await mia.size(1280, 900);
  await mia.dark(false);

  // What an agent changes comes by itself.
  await draw(board, "checkout", { data: { nodes: [{ key: "cache", name: "Cache" }], arrows: [{ from: "api", to: "cache" }] } });
  for (let i = 0; i < 30 && !(await mia.run(`!!${mia.part("Checkout", "cache")}`)); i++) await wait(1000);
  await mia.until("the cache", `!!${mia.part("Checkout", "cache")}`);

  // Files, for members and guests alike.
  for (const [who, at] of [[t, b], [mia, window]]) {
    const folder = join(process.env.FOLDER, who === t ? "asha-files" : "mia-files");
    mkdirSync(folder, { recursive: true });
    const { targetInfo } = await at.cdp("Target.getTargetInfo");
    await at.cdp("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: folder, browserContextId: targetInfo.browserContextId });
    const file = async (name) => {
      for (let i = 0; i < 200 && !existsSync(join(folder, name)); i++) await wait(50);
      if (!existsSync(join(folder, name))) throw new Error(`no ${name}, but ${readdirSync(folder)}`);
      await wait(50);
      return readFileSync(join(folder, name));
    };
    const save = async (what, as, name) => {
      await (who === t ? menu(who, "Export") : who.press("Export"));
      await who.choose("What", what);
      await who.choose("As", as);
      if (as.startsWith("PNG") && what === "The whole board") await who.look(who === t ? "layers-export" : "layers-guest-export");
      await who.press("Download");
      await who.until("the dialog closing", `!document.querySelector("[role=dialog]")`);
      return file(name);
    };
    same("a PNG", (await save("The whole board", "PNG, a picture", "Shop.png")).subarray(1, 4).toString(), "PNG");
    const svg = (await save("Checkout", "SVG, sharp at any size", "Checkout.svg")).toString();
    same("an SVG with its fonts", [svg.startsWith("<svg"), svg.includes("@font-face"), svg.includes("var(--")], [true, true, false]);
    same("the texts", (await save("The whole board", "Markdown, only the texts", "Shop.md")).toString().includes("## How it pays"), true);
    same("the data", JSON.parse(await save("The whole board", "JSON, the data", "Shop.json")).diagrams[0].data.nodes.length, 4);
    // The fonts inside of it work, also as a picture, where nothing can be loaded.
    // PDF: only the pages are printed.
    await who.run("window.print = () => { window.printed = [...document.querySelectorAll('[data-slot=print-pages] img')].map((i) => i.naturalWidth > 0); }; 0");
    await (who === t ? menu(who, "Export") : who.press("Export"));
    await who.choose("As", "PDF, a page for each diagram");
    await who.press("Print or save");
    await who.until("the print view", "!!window.printed");
    same("one page", await who.run("window.printed"), [true]);
    const { data } = await at.cdp("Page.printToPDF", {});
    same("a PDF with one page", (Buffer.from(data, "base64").toString("latin1").match(/\/Type\s*\/Page\b(?!s)/g) ?? []).length, 1);
    await who.run("dispatchEvent(new Event('afterprint')); 0");
    await who.until("everything closed", `!document.querySelector("[data-slot=print-pages], [role=dialog]")`);
  }

  // Removed: it ends at once, also where it is open.
  await menu(t, "Share with a link");
  await press("Remove the link Mia");
  await see("The link does not work any more.");
  await mia.until("it ends", `(window.dispatchEvent(new Event("focus")), document.body.innerText.includes("This link does not work"))`).catch(() => mia.see("This link does not work"));
  await mia.look("layers-guest-gone");

  // Switched off for the workspace.
  await press("Links are allowed in this workspace", "[role=switch]");
  await see("none of them works");
  await press("Close");
  await mia.open("/layers/shared");
  await mia.see("This link does not work");
});
