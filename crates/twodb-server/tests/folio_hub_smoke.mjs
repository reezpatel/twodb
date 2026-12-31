import { browser } from "./browser.mjs";
import { folioTools, MOUSE } from "./folio_tools.mjs";

await browser(async (b) => {
  const t = folioTools(b);
  const { run, until, see, press, cdp, call, key, write } = t;
  await t.signUp();
  await press("Folio", '[aria-label="Apps"] a');
  await until("the space in the hub address", `location.pathname.includes("/folio/")`);
  await see("No pages. Use + to write the first one.");
  const workspace = await run(`location.pathname.split("/")[2]`);
  const space = await run(`location.pathname.split("/")[4]`);
  await t.click("New page in General", `document.querySelector('aside button[aria-label="New page in General"]')`);
  await until("the blank page", `document.querySelector("[aria-label=Title]")`);
  await cdp("Input.insertText", { text: "Migration page" });
  await key("Enter");
  await write("Original content");
  await until("saved", `[...document.querySelectorAll("header")].some((h) => /\\bSaved\\b/.test(h.innerText))`);
  const page = await run(`location.pathname.match(/\\/p\\/([0-9A-Z]{26})/)?.[1]`);
  // Direct section creation belongs to the named space, even when another one is open.
  const garden = await call("kernel.space.create", { name: "Garden" });
  await b.open(`/w/${workspace}/folio/${garden}?section=space-${garden}`);
  await until("the second space loads", `document.body.innerText.includes("No pages. Use + to write the first one.")`);
  await t.click("New page in Garden", `document.querySelector('aside button[aria-label="New page in Garden"]')`);
  await until("the blank garden page", `document.activeElement?.getAttribute("aria-label") === "Title"`);
  await cdp("Input.insertText", { text: "Pond" });
  const pond = await run(`location.pathname.match(/\\/p\\/([0-9A-Z]{26})/)?.[1]`);
  // Conversion through the actual slash menu.
  await b.open(`/w/${workspace}/folio/${space}/p/${page}?section=space-${space}`);
  await until("the original page", `document.querySelector("[data-slot=page-editor] [role=textbox]")`);
  await t.isSaved();
  await t.into(0);
  await key("End");
  await key("Enter");
  await write("/database");
  await press("Convert page to database", "[role=option]");
  await see("Convert this page to a table?");
  await press("Convert to table", "[role=dialog] [type=submit]");
  await until("converted", `document.querySelector("[role=grid]")`);
  const rows = await call("folio.row.list", { database: page, sort: [], trashed: false, count: 10, today: "2027-01-01" }, space);
  if (rows.rows.length !== 1) throw new Error("expected one migrated row");
  const first = await call("folio.page.get", { id: rows.rows[0].id }, space);
  if (!first.blocks.some((b) => JSON.stringify(b.content).includes("Original content"))) throw new Error("original content missing from first row");
  // Inline database keeps the surrounding page content.
  await b.open(`/w/${workspace}/folio/${garden}/p/${pond}?section=space-${garden}`);
  await until("the inline host page", `document.querySelector("[data-slot=page-editor] [role=textbox]")`);
  await t.into(0);
  await key("End");
  await key("Enter");
  await write("Before the table");
  await key("Enter");
  await write("/inline database");
  await press("Inline database", "[role=option]");
  await see("Which database?");
  await cdp("Input.insertText", { text: "Embedded research" });
  await press("New database “Embedded research”", "[role=option]");
  await until("the inline database", `document.body.innerText.includes("Embedded research") && !!document.querySelector("[role=grid]")`);
  await see("Before the table");
  await see("New row");
  // Link another database of this same space. A database of General is not offered here.
  await run(`document.querySelector('aside button[aria-label="New page in Garden"]').click()`);
  await until("a second garden page", `document.activeElement?.getAttribute("aria-label") === "Title" && document.activeElement.value === ""`);
  await cdp("Input.insertText", { text: "Linked projects" });
  await t.isSaved();
  await t.into(0);
  await key("End");
  await key("Enter");
  await write("/database");
  await press("Convert page to database", "[role=option]");
  await press("Convert to table", "[role=dialog] [type=submit]");
  await until("the second garden database", `document.querySelector("[role=grid]")`);
  await b.open(`/w/${workspace}/folio/${garden}/p/${pond}?section=space-${garden}`);
  await until("the inline host again", `document.querySelector("[data-slot=page-editor] [role=textbox]")`);
  // Link the database that was converted earlier; its views remain available.
  await t.into(0);
  await key("End");
  await key("Enter");
  await write("/inline database");
  await press("Inline database", "[role=option]");
  await see("Which database?");
  await press("Linked projects", "[role=option]");
  await until("the linked inline database", `[...document.querySelectorAll("[role=grid]")].length === 2`);
  await see("Linked projects");
  // A section can be renamed and deleted without touching its space.
  await t.click("Options of Garden", `document.querySelector('aside button[aria-label="Options of Garden"]')`);
  await press("Rename", "[role=menuitem]");
  await t.type("Section name", "Garden notes");
  await press("Rename", "[role=dialog] [type=submit]");
  await until("the renamed section", `document.body.innerText.toLowerCase().includes("garden notes")`);
  await t.click("Options of Garden notes", `document.querySelector('aside button[aria-label="Options of Garden notes"]')`);
  await press("Delete", "[role=menuitem]");
  await see("Delete the Garden notes section?");
  await press("Delete section", "[role=dialog] [type=submit]");
  await until("back in the remaining space", `location.pathname.includes("/folio/${space}")`);
  // A custom section selects one space when it is made.
  await press("New section", "aside button");
  await t.type("Section name", "Projects");
  await t.choose("Linked space", "General");
  await press("Add section", "[role=dialog] [type=submit]");
  await until("custom section", `/^[0-9A-Z]{26}$/.test(new URLSearchParams(location.search).get("section") ?? "")`);
  await until("the new section label", `document.body.innerText.toLowerCase().includes("projects")`);
  // Phone: the shell and page remain usable, and its search is in the header.
  await b.size(390, 844);
  await until("phone layout", `document.querySelector("[role=grid]") && innerWidth === 390`);
  await press("Search", "header button");
  await see("Search this space");
  await b.picture("folio-hub-phone");
  // Old standalone links forward to the same page in the hub.
  await b.size(1280, 900);
  await b.open(`/folio/${space}/p/${page}?workspace=${workspace}`);
  await until("the legacy address forwards", `location.pathname === "/w/${workspace}/folio/${space}/p/${page}"`);
  await until("the converted page after forwarding", `document.querySelector("[role=grid]")`);
}, { width: 1280, ...MOUSE });

