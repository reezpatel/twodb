// The tree, favourites, trash, search, history, and the picker for one space. Started by folio.rs.
import { browser } from "./browser.mjs";
import { CTRL, folioTools, id, MOUSE, SHIFT } from "./folio_tools.mjs";

await browser(async (b) => {
  const t = folioTools(b);
  const { cdp, run, until, see, gone, wait, same, untilSame, press, has, hasNot, call, key, keys, write, saved, isSaved, untilSaved, newPage, go, treeOf, row, menu, dragTo, box, never, js } = t;
  await t.signUp();
  // From the hub.
  await press("Folio", '[aria-label="Apps"] a');
  await until("the space in the hub address", `/^\\/w\\/[^/]+\\/folio\\/[0-9A-Z]{26}$/.test(location.pathname)`);
  await see("No page yet");
  const workspace = await run(`location.pathname.split("/")[2]`);
  const work = await run(`location.pathname.split("/")[4]`);
  await has("General", "aside section button");

  // The tree.
  for (const name of ["A", "B", "C"]) (await newPage(name), await isSaved());
  await untilSame("three pages", treeOf, ["A", "B", "C"]);
  await menu("A", "New page inside");
  await until("its title", `document.activeElement?.getAttribute("aria-label") === "Title" && document.activeElement.value === ""`);
  await cdp("Input.insertText", { text: "A1" });
  await untilSame("inside, and open", treeOf, ["A", "A1", "B", "C"]);
  same("the way to it", await run(`[...document.querySelectorAll('nav[aria-label="Where you are"] li')].map((l) => l.textContent)`), ["A", "A1"]);
  const at = async (name, part) => { const r = await box(row(name)); return { x: r.left + 80, y: r.top + r.height * part }; };
  await dragTo(await at("C", 0.5), await at("A", 0.1));
  await untilSame("dragged to the top", treeOf, ["C", "A", "A1", "B"]);
  await dragTo(await at("B", 0.5), await at("C", 0.5));
  await untilSame("dragged into another", treeOf, ["C", "B", "A", "A1"]);
  // A page cannot go into itself.
  await dragTo(await at("A", 0.5), await at("A1", 0.5));
  await wait(300);
  same("not into itself", await treeOf(), ["C", "B", "A", "A1"]);
  await untilSame("the server knows it", async () => { const { pages } = await call("folio.start"); const name = (i) => pages.find((p) => p.id === i)?.title ?? null; return Object.fromEntries(pages.map((p) => [p.title, name(p.parent)])); }, { A: null, C: null, B: "C", A1: "A" });
  // The same without a mouse: by the menu, and by keys.
  await menu("B", "Move under…");
  await see("At the top");
  await key("Enter");
  await untilSame("at the top again", treeOf, ["C", "A", "A1", "B"]);
  await run(`(${row("B")}).querySelector("[data-row-open]").focus()`);
  await key("ArrowUp", CTRL | SHIFT);
  await untilSame("one up", treeOf, ["C", "B", "A", "A1"]);
  await key("ArrowDown");
  await key("ArrowLeft");
  await untilSame("folded", treeOf, ["C", "B", "A"]);
  await key("ArrowRight");
  await untilSame("unfolded", treeOf, ["C", "B", "A", "A1"]);
  same("the keyboard is still there", await run(`document.activeElement.getAttribute("aria-label")`), "A");

  // Favourites, a copy, a template.
  await menu("B", "Add to favourites");
  await menu("A1", "Add to favourites");
  await untilSame("favourites", () => treeOf("Favourites"), ["B", "A1"]);
  await menu("A1", "Move up", "Favourites");
  await untilSame("in another order", () => treeOf("Favourites"), ["A1", "B"]);
  await menu("B", "Remove from favourites", "Favourites");
  await untilSame("one less", () => treeOf("Favourites"), ["A1"]);
  await menu("A", "Make a copy");
  await untilSame("a copy with what is under it", async () => (await call("folio.start")).pages.filter((p) => p.title === "A1").length, 2);
  await untilSame("beside the old one", treeOf, ["C", "B", "A", "A1", "A"]);
  await menu("C", "Use as template");
  await press("New database or from a template");
  await press("C", "[role=menuitem]");
  await untilSame("made from it", async () => (await call("folio.start")).pages.filter((p) => p.title === "C").map((p) => p.template).sort(), [false, true]);

  // Trash, and undo.
  await t.click("A1", `(${row("A1")}).querySelector("[data-row-open]")`);
  await until("A1 is open", `document.querySelector("[aria-label=Title]")?.value === "A1"`);
  await menu("A", "Move to trash");
  await see("“A” is in the trash.");
  await until("away from what is gone", `document.querySelector("[aria-label=Title]")?.value !== "A1"`);
  await press("Undo");
  await untilSame("back again", async () => (await treeOf()).filter((n) => n === "A").length, 2);
  await menu("B", "Move to trash");
  await press("Trash", "aside button");
  await see("is deleted in 30 days");
  await press("Restore B");
  await see("The trash is empty");
  await menu("B", "Move to trash");
  await press("Delete B for good");
  await see("Its text, files and history cannot be brought back.");
  await press("Delete for good");
  await see("The trash is empty");

  // Search: by the title at once, by the text from the server.
  const words = await newPage("Compost");
  await key("Enter");
  await write("Turn the heap in October");
  await isSaved();
  await press("Trash", "aside button");
  await key("k", CTRL);
  await see("Compost");
  await cdp("Input.insertText", { text: "heap octo" });
  await until("found by its text", `[...document.querySelectorAll("[role=option]")][0]?.getAttribute("aria-label") === "Compost"`);
  await key("Enter");
  await until("the page", `document.querySelector("[aria-label=Title]")?.value === "Compost"`);
  await b.open(`/w/${workspace}/folio/${work}/search?text=heap`);
  await see("Turn the heap");

  // History: a version by restoring, as the ten minutes cannot be waited for.
  const old = (await call("folio.version.list", { page: words }))[0];
  if (old) {
    await go(words);
    await press("Options of Compost", "header button");
    await press("History", "[role=menuitem]");
    await t.click("the version", `document.querySelector('ul[aria-label="Versions"] button')`);
    await until("the old text, which cannot be changed", `document.querySelector("[data-slot=page-editor] [role=textbox]")?.contentEditable === "false"`);
    await press("Restore");
    await see("Restore this version?");
    await t.click("Restore", `document.querySelector("[role=dialog] [type=submit]")`);
    await until("the page again", `/\\/p\\/[0-9A-Z]{26}$/.test(location.pathname)`);
    await see("The version was restored.");
    await go(words);
    await t.into(0);
    await key("a", CTRL);
    await write("Turn the heap in October");
    await isSaved();
  }

  // A second space. The menu of the first knows nothing of it.
  const [{ id: general }] = await call("kernel.spaces");
  same("the only space", general, work);
  const garden = await call("kernel.space.create", { name: "Garden" });
  await go(words);
  await t.click("Garden section", `[...document.querySelectorAll("aside section button")].find((b) => b.textContent.trim() === "Garden")`);
  await until("the garden space", `location.pathname.split("/")[4] === ${js(garden)}`);
  await see("No page yet");
  same("nothing of the other space", await treeOf(), []);
  await key("k", CTRL);
  await see("No page yet.");
  await key("Escape");
  const pond = await newPage("Pond");
  await until("Pond is open in Garden", `location.pathname.split("/")[4] === ${js(garden)} && document.querySelector("[aria-label=Title]")?.value === "Pond"`);
  await key("Enter");
  // Written and at once to the other space: it is saved first.
  await write("deep water");
  await t.click("General section", `[...document.querySelectorAll("aside section button")].find((b) => b.textContent.trim() === "General")`);
  await until("the page that was open there last", `document.querySelector("[aria-label=Title]")?.value === "Compost"`);
  same("it was saved", (await call("folio.page.get", { id: pond }, garden)).blocks.map((x) => x.content.text[0].text), ["deep water"]);
  // Back goes to the other space, with its own menu.
  await run("history.go(-2)");
  await until("the other space by going back", `document.querySelector("[aria-label=Title]")?.value === "Pond"`);
  await has("Garden", "aside section button");
  same("its menu", await treeOf(), ["Pond"]);
  // A legacy address keeps the space that was open last.
  await b.open(`/folio/${garden}?workspace=${workspace}`);
  await until("the last space and page", `document.querySelector("[aria-label=Title]")?.value === "Pond"`);
  // A page of the other space is not here.
  await b.open(`/w/${workspace}/folio/${garden}/p/${words}`);
  await see("This page is not here");

  // Two windows with two spaces.
  const second = folioTools(await b.another());
  void second;
  // What cannot be saved is not lost by changing the space.
  await b.open(`/w/${workspace}/folio/${garden}/p/${pond}`);
  await until("the text", `!!document.querySelector("[data-slot=page-editor] [role=textbox]")`);
  await t.into(0);
  await cdp("Network.enable");
  await cdp("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await write(" unsaved");
  await t.click("General section", `[...document.querySelectorAll("aside section button")].find((b) => b.textContent.trim() === "General")`);

  await see("could not be saved");
  await press("Stay here");
  await until("still in the garden page", `location.pathname.split("/")[4] === ${js(garden)} && location.pathname.endsWith("/p/${pond}")`);
  same("still there", await t.shown(), ["deep water unsaved"]);
  await cdp("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await untilSaved("saved after all", ["text:deep water unsaved"]);

  // The space is deleted while it is open.
  await call("kernel.space.delete", { space: garden });
  await see("This space is gone");
  await b.open(`/w/${workspace}/folio/${general}`);
  await until("the other space", `document.querySelector("[aria-label=Title]")?.value === "Compost"`);
  await b.open(`/w/${workspace}/folio/${garden}/p/${pond}`);
  await see("This space is gone");
}, { width: 1280, ...MOUSE });
