// Every screen of Folio, wide and on a phone, light and dark: nothing cut off, covered or without a name, and the rules of axe.
// Also what is different on a phone. Started by folio.rs.
import { browser } from "./browser.mjs";
import { folioTools, id, MOUSE } from "./folio_tools.mjs";

await browser(async (b) => {
  const t = folioTools(b);
  const { cdp, run, until, see, wait, same, press, keys, key, write, call, size, dark, look, treeOf, untilSame, has } = t;
  await t.signUp();
  await b.open("/folio");
  await see("No page yet");
  await look("folio-empty");
  const space = await run(`location.pathname.split("/")[4]`);

  // Something of everything, with long and strange names.
  const long = "A very long title that certainly does not fit into one line of any phone, and Donaudampfschifffahrtsgesellschaftskapitän too";
  const pages = {};
  const make = async (name, title, parent = null, icon = "") => (pages[name] = (await call("folio.page.create", { id: id(), parent, place: "a" + Object.keys(pages).length, title, icon })).id);
  await make("garden", "Garden plan", null, "🌱");
  await make("beds", long, pages.garden);
  await make("pond", "", pages.beds);
  await make("shed", "Tool shed", null, "🏚️");
  await make("gone", "Old notes");
  await make("template", "Weekly plan");
  await call("folio.page.change", { id: pages.template, template: true });
  await call("folio.favorite.set", { page: pages.beds, place: "a0" });
  await call("folio.page.trash", { ids: [pages.gone] });
  let n = 0;
  const block = (kind, content = {}, depth = 0) => ({ Add: { block: { id: id(), kind, depth, content, place: "b" + String(n++).padStart(2, "0"), version: 0, edited_by: "01MAJF00000000000000000000" } } });
  const words = (...text) => ({ text: text.map((x) => (typeof x === "string" ? { text: x } : x)) });
  const answer = await call("folio.page.write", { page: pages.garden, groups: [[
    block("text", words("Peas and beans go to the ", { text: "south side", marks: ["bold"] }, ", the ", { text: "pond", marks: ["italic", "underline"] }, " stays. See ", { page: pages.shed }, " and ", { text: "this site", link: "https://example.org" }, ", or type ", { text: "cargo run", marks: ["code"] }, ".")),
    block("heading", { ...words("Beds"), level: 1 }), block("bullet", words("Peas")), block("bullet", words("Sugar peas, which need a net because they get higher than everything else that grows here"), 1), block("bullet", words("Early ones"), 2), block("bullet", words("Beans")),
    block("heading", { ...words("What to do"), level: 2 }), block("todo", { ...words("Buy a net"), done: true }), block("todo", { ...words("Dig"), done: false }), block("number", words("Measure")), block("number", words("Cut")), block("number", words("Put it up")),
    block("heading", { ...words("Good to know"), level: 3 }), block("quote", words("A garden is never finished.")), block("callout", { ...words("No water in the evening, because of the snails."), icon: "🐌" }), block("toggle", words("More about snails")), block("text", words("They sleep at noon."), 1),
    block("code", { code: "let beds = 4;\nlet a_very_long_name_that_goes_on = \"and on and on and on and on and on and on and on\";", language: "rust" }), block("divider"), block("page", { page: pages.shed }), block("text", words("averylongwordwithoutanyspaces".repeat(6))),
  ]] });
  same("written", !!answer[0].Saved, true);
  await call("folio.page.write", { page: pages.shed, groups: [[block("text", words("Tools for the ", { page: pages.garden }))]] });

  const at = async (path, ready) => {
    await b.open(`/w/${await run("location.pathname.split('/')[2]")}/folio/${space}${path}`);
    await until(`what is at ${path}`, ready);
    await wait(150);
  };
  const editor = `document.querySelectorAll("[data-slot=page-editor] [role=textbox] > *").length > 0`;
  const all = async (how) => {
    await at(`/p/${pages.garden}`, editor);
    await look(`folio-${how}-page`);
    await run(`document.querySelector("[data-slot=document-page]").scrollTo(0, 99999)`);
    await wait(150);
    await look(`folio-${how}-page-end`);
    await at(`/p/${pages.beds}`, editor);
    await look(`folio-${how}-long-title`);
    await at(`/p/${pages.garden}/history`, `!document.body.innerText.includes("Loading")`);
    await look(`folio-${how}-history`);
    await at("/trash", `document.body.innerText.includes("Old notes")`);
    await look(`folio-${how}-trash`);
    await at("/search?text=peas", `document.body.innerText.includes("Garden plan")`);
    await look(`folio-${how}-search`);
    await at(`/p/01MAJF00000000000000000009`, `document.body.innerText.includes("This page is not here")`);
    await look(`folio-${how}-not-here`);
  };
  const opened = async (how) => {
    await at(`/p/${pages.shed}`, editor);
    await press("Options of Tool shed", "header button");
    await wait(200);
    await look(`folio-${how}-page-menu`);
    await keys("Escape");
    await until("the menu closing", `!document.querySelector("[role=menu]")`);
    await press("Add to favourites", "header button");
    await has("Remove from favourites", "header button");
    await press("Remove from favourites", "header button");
    await t.into(0);
    await key("Enter");
    await write("/");
    await see("To-do");
    await look(`folio-${how}-blocks`);
    await key("Escape");
    await key("Backspace");
    await write("@");
    await see("Garden plan");
    await look(`folio-${how}-link`);
    await key("Escape");
    await key("Backspace");
    await key("Backspace");
    await t.isSaved();
    await press("Icon 🏚️, change it");
    await until("the emoji", `document.querySelectorAll("[data-emoji]").length > 100`);
    await look(`folio-${how}-icon`);
    await keys("Escape");
  };
  await all("wide");
  await opened("wide");
  await run("document.activeElement?.blur()");
  await keys("?");
  await see("Keys anywhere, while you are not typing");
  await look("folio-wide-keys");
  await keys("Escape");
  await press("New section", "aside button");
  await wait(200);
  await look("folio-wide-sections");
  await keys("Escape");
  await dark(true);
  await all("dark");
  await opened("dark");
  await size(390, 800);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await all("phone-dark");
  await dark(false);
  await all("phone");
  await opened("phone");

  // A phone: the shared hub shell shows its menu over the page, one thing at a time.
  await b.open(`/w/${await run("location.pathname.split('/')[2]")}/folio/${space}`);
  await until("the empty space", `document.body.innerText.includes("Choose a page")`);
  await press("Show menu", "header button");
  await untilSame("the tree", treeOf, ["Garden plan", "Tool shed", "Weekly plan"]);
  await until("the menu over the page", `document.querySelector("[data-slot=sidebar]").checkVisibility()`);
  await has("General", "aside section button");
  await look("folio-phone-tree");
  await press("Options of Tool shed", "[data-slot=sidebar] button");
  await wait(200);
  await look("folio-phone-tree-menu");
  await keys("Escape");
  await until("the menu closing", `!document.querySelector("[role=menu]")`);
  await t.click("the page", `(${t.row("Tool shed")}).querySelector("[data-row-open]")`);
  await until("the page instead of the tree", `document.querySelector("[aria-label=Title]")?.value === "Tool shed" && !document.querySelector("[data-slot=sidebar]").checkVisibility()`);
  await press("Show menu", "header button");
  await until("the tree again", `document.querySelector("[data-slot=sidebar]").checkVisibility()`);
}, { width: 1440, strict: true, ...MOUSE });
