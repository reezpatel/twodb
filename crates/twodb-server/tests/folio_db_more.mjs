// Databases of Folio with the mouse: the width and order of columns, colors and removed choices, pictures in a gallery, a large paste, and
// every condition of every type. Started by folio.rs.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { browser } from "./browser.mjs";
import { folioTools, MOUSE } from "./folio_tools.mjs";
import { dbTools } from "./folio_db_tools.mjs";

/** A picture of one color. */
function png(rgb, width = 600, height = 400) {
  const table = Array.from({ length: 256 }, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]); const out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head.set([8, 2, 0, 0, 0], 8);
  const line = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from(rgb))]);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.concat(Array(height).fill(line)))), chunk("IEND", Buffer.alloc(0))]);
}

await browser(async (b) => {
  const t = dbTools(b, folioTools(b));
  const { cdp, run, until, see, same, press, key, write, fill, choose, untilSame, tableIs, columnMenu, noDialog, info, rows, click, cell, call, js, wait, dragTo, box } = t;
  await t.signUp();
  await b.open("/folio");
  await see("No page yet");
  const me = (await call("kernel.me")).user;
  const day = (by) => run(`(() => { const d = new Date(); d.setDate(d.getDate() + ${by}); return d.toLocaleDateString("sv"); })()`);
  const days = [await day(-1), await day(0), await day(1)];
  const beds = await t.made("Beds", {}, ["North", "South"]);
  const all = ["Apple", "Bean", "Corn", "Dill"];
  const number = { Number: { decimals: 0, unit: "" } };
  const d = await t.made("Plants", { Note: "Text", Size: number, State: "Choice", Tags: "Choices", Done: "Checkbox", When: "Day", At: "Time", Who: "People", Site: "Link", Maker: "CreatedBy", Papers: "Files", Bed: { Relation: { database: beds.id, other: t.rowId(), one: false } } }, all,
    (_, i, pick) => ({
      ...[{ Note: { Text: "Red fruit" }, Size: { Number: 1 }, State: { Text: pick.Open }, Tags: { Many: [pick.sweet] }, Who: { Many: [me] }, Site: { Text: "https://apple.example" }, Bed: { Many: [beds.rows.North] } },
        { Note: { Text: "green" }, Size: { Number: 2 }, State: { Text: pick.Done }, Tags: { Many: [pick.sweet, pick.fresh] }, Bed: { Many: [beds.rows.North, beds.rows.South] } },
        { Size: { Number: 3 }, Tags: { Many: [pick.fresh] }, Bed: { Many: [beds.rows.South] } },
        { Note: { Text: "red" }, State: { Text: pick.Open } }][i],
      ...(i % 2 ? {} : { Done: { Yes: true } }),
      ...(i < 3 ? { When: { Text: days[i] }, At: { Time: Date.parse(`${days[i]}T12:00Z`) } } : {}),
    }),
    { State: { Open: "#4f63ad", Done: "#3f8a5c", Later: "#b4791f" }, Tags: { sweet: "#4f63ad", fresh: "#3f8a5c" } }, "a1");
  await t.openDb(d.id);
  const names = (what, should) => tableIs(what, ["Name"], should);
  await names("all rows", all);

  // A column is made wider at its edge, and the view keeps it.
  const head = (name) => `document.querySelector('[data-slot=data-grid] [aria-label="${name}, column"]').closest("[data-column]")`;
  const width = async (name) => (await box(head(name))).width;
  const before = await width("Note");
  const edge = await box(`${head("Note")}.querySelector("[data-resize]")`);
  await dragTo(edge, { x: edge.x + 90, y: edge.y });
  await untilSame("it is wider", () => width("Note"), before + 90);
  await untilSame("the view keeps the width", async () => (await info(d.id)).views[0].columns.find((c) => c.column === d.ids.Note)?.width, before + 90);
  // Not narrower than it can be used.
  const now = await box(`${head("Note")}.querySelector("[data-resize]")`);
  await dragTo(now, { x: now.x - 900, y: now.y });
  await untilSame("the smallest width", () => width("Note"), 60);
  // Another place, before the one it is dropped on. The title stays the first.
  const order = () => run(`[...document.querySelectorAll('[data-slot=data-grid] [role=columnheader] [aria-label$=", column"]')].map((c) => c.getAttribute("aria-label").replace(", column", "")).slice(0, 4)`);
  await dragTo(await box(head("State")), await box(head("Note")).then((x) => ({ x: x.left + 4, y: x.y })));
  await untilSame("moved with the mouse", order, ["Name", "State", "Note", "Size"]);
  await dragTo(await box(head("Size")), await box(head("Name")).then((x) => ({ x: x.left + 4, y: x.y })));
  await untilSame("behind the title", order, ["Name", "Size", "State", "Note"]);
  await run("location.reload()");
  await names("after loading", all);
  same("the view keeps it all", [await order(), await width("Note")], [["Name", "Size", "State", "Note"], 60]);

  // Another color for a choice.
  const color = () => run(`getComputedStyle((${cell("Bean", "State")}).querySelector("[data-slot=tag], span[style]")).cssText || (${cell("Bean", "State")}).innerHTML`);
  const old = await color();
  await columnMenu("State", "Edit the property");
  await press("Color of Done");
  await press("Red", "[role=radio]");
  await key("Escape");
  await until("the colors closing", `!document.querySelector("[role=radiogroup]")`);
  await press("Save", "[role=dialog] button");
  await noDialog();
  await untilSame("the color is saved", async () => (await info(d.id)).columns.find((c) => c.name === "State").choices.find((c) => c.name === "Done").color, "#c8323f");
  await untilSame("and shown", async () => (await color()) !== old, true);
  // A removed choice says first who loses it.
  await columnMenu("State", "Edit the property");
  await press("Remove Open");
  await press("Remove Later");
  await press("Save", "[role=dialog] button");
  await see("“Open”: 2 rows will lose it.");
  await see("“Later”: no row has it.");
  await see("This cannot be undone.");
  await press("Cancel", "[role=dialog] button");
  same("nothing is gone yet", (await info(d.id)).columns.find((c) => c.name === "State").choices.length, 3);
  await press("Save", "[role=dialog] button");
  await press("Remove", "[role=dialog] button");
  await noDialog();
  await tableIs("two rows have none", ["Name", "State"], ["Apple | ", "Bean | Done", "Corn | ", "Dill | "]);
  await untilSame("one choice is left", async () => (await info(d.id)).columns.find((c) => c.name === "State").choices.map((c) => c.name), ["Done"]);

  // A file in a cell, and a picture in the text of a row.
  const folder = mkdtempSync(join(tmpdir(), "folio-"));
  writeFileSync(join(folder, "bean.png"), png([60, 120, 90]));
  await run(`${head("Papers")}.scrollIntoView({ inline: "center", block: "nearest" })`);
  await wait(200);
  await t.twice("Apple", "Papers");
  await until("the field for files", `!!document.querySelector('input[aria-label="Files for Papers"]')`);
  await run(`(() => { const f = document.querySelector('input[aria-label="Files for Papers"]'); const d = new DataTransfer(); d.items.add(new File([Uint8Array.from(atob(${js(png([200, 40, 40]).toString("base64"))}), (c) => c.charCodeAt(0))], "apple.png", { type: "image/png" })); f.files = d.files; f.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await untilSame("a file in the cell", async () => (await rows(d.id))[0].cells[d.ids.Papers]?.Many?.length, 1);
  await key("Escape");
  await noDialog();
  await t.openDb(d.id, `?row=${d.rows.Bean}`);
  await until("the text of the row", `!!document.querySelector("[aria-label='The open row'] [data-slot=page-editor] [role=textbox]")`);
  await click("the text", `document.querySelector("[aria-label='The open row'] [data-slot=page-editor] [role=textbox]")`);
  await write("/pic");
  await until("a picture is offered", `[...document.querySelectorAll("[role=option]")].some((o) => o.innerText.includes("Picture"))`);
  await cdp("Page.setInterceptFileChooserDialog", { enabled: true });
  const chosen = new Promise((ok) => b.on("Page.fileChooserOpened", ok));
  await key("Enter");
  const { backendNodeId } = await chosen;
  await cdp("DOM.setFileInputFiles", { files: [join(folder, "bean.png")], backendNodeId });
  await untilSame("the row knows its picture", async () => !!(await rows(d.id))[1].picture, true);
  // The gallery shows the first picture of each text without reading the texts.
  const view = async (name, picture) => {
    const id = t.rowId();
    await call("folio.view.save", { database: d.id, view: { id, name, kind: { Gallery: { picture } }, filter: null, sort: [], group: null, columns: [], place: "c" + name } });
    return id;
  };
  const [texts, papers] = [await view("Texts", null), await view("Papers", d.ids.Papers)];
  const pictures = () => run(`Object.fromEntries([...document.querySelectorAll("[data-slot=picture-card]")].map((c) => { const i = c.querySelector("img"); if (!i?.naturalWidth) return [c.querySelector("button").getAttribute("aria-label"), null]; const x = new OffscreenCanvas(1, 1).getContext("2d"); x.drawImage(i, 0, 0, 1, 1); const [r, g] = x.getImageData(0, 0, 1, 1).data; return [c.querySelector("button").getAttribute("aria-label"), r > g ? "red" : "green"]; }))`);
  await cdp("Network.enable");
  const asked = [], gets = [];
  b.on("Network.requestWillBeSent", (e) => { const m = /"method":"([^"]+)".*?"params":(\{.*?\})/.exec(e.request.postData ?? ""); asked.push(m?.[1]); if (m?.[1] === "folio.page.get") gets.push(m[2]); });
  await t.openDb(d.id, `?view=${texts}`);
  await untilSame("the pictures of the texts", pictures, { Apple: null, Bean: "green", Corn: null, Dill: null });
  same("no text of a row is read for it", gets.filter((g) => !g.includes(d.id)), []);
  same("only the picture that there is", asked.filter((m) => m === "folio.file.link").length, 1);
  await t.openDb(d.id, `?view=${papers}`);
  await untilSame("the pictures of a property", pictures, { Apple: "red", Bean: null, Corn: null, Dill: null });

  // More than 500 cells at once: asked first, and Cancel changes nothing.
  const big = await t.made("Many", { A: "Text", B: number }, ["One"], undefined, {}, "a2");
  await t.openDb(big.id);
  await names("one row", ["One"]);
  const text = Array.from({ length: 200 }, (_, i) => `Row ${i}\tnote ${i}\t${i}`).join("\n");
  await click("the first cell", cell("One", "Name"));
  await t.pasteInto(text);
  await see("Paste 600 cells?");
  await press("Cancel", "[role=dialog] button");
  await noDialog();
  same("nothing has changed", (await rows(big.id)).length, 1);
  // The keyboard is in the table again.
  await until("the table has the keyboard", `!!document.activeElement?.closest("[data-slot=data-grid]")`);
  await t.pasteInto(text);
  await press("Paste", "[role=dialog] button");
  await t.toast("600 cells pasted, with 199 new rows.");
  await untilSame("all of them", async () => { const all = await rows(big.id); return [all.length, all.at(-1).cells[big.ids.Name], all.at(-1).cells[big.ids.B], all[0].cells[big.ids.A]]; }, [200, { Text: "Row 199" }, { Number: 199 }, { Text: "note 0" }]);

  // Every condition of every type, as it is chosen on the screen.
  await t.openDb(d.id);
  await press("Filter");
  await press("Add condition", "[role=dialog] button");
  const seen = [];
  /** Conditions of one property with the rows they show. The value stays when only the condition changes. */
  const conditions = async (property, value, should) => {
    await choose("Property", property);
    let first = true;
    for (const [how, found] of Object.entries(should)) {
      if ((await run(`byName("[role=combobox]", "Condition")?.textContent.trim()`)) !== how) await choose("Condition", how);
      if (first) await value?.();
      first = false;
      await names(`${property} ${how}`, found);
      seen.push(`${property} ${how}`);
    }
    await press("Condition", "[role=combobox]");
    await until("the conditions", `!!document.querySelector("[role=listbox]")`);
    same(`all conditions of ${property}`, (await run(`[...document.querySelectorAll("[role=option]")].map((o) => o.innerText.trim())`)).sort(), Object.keys(should).sort());
    await key("Escape");
    await until("the list closing", `!document.querySelector("[role=listbox]")`);
  };
  const pick = (...options) => async () => {
    for (const [i, o] of options.entries()) {
      if (!i) await click("the value", `[...document.querySelectorAll('[role=dialog] [aria-label="Condition 1"] button')].find((x) => /^Value\\b/.test(x.getAttribute("aria-label")))`);
      await press(o, "[role=option]");
    }
    await key("Escape");
    await until("the values closing", `!document.querySelector("[role=listbox]")`);
  };
  const [A, B, C, D] = all;
  const EMPTY = (filled) => ({ "is empty": all.filter((x) => !filled.includes(x)), "is not empty": filled });
  await conditions("Note", () => fill("Value", "red"), { contains: [A, D], "does not contain": [B, C], is: [D], "is not": [A, B, C], "starts with": [A, D], ...EMPTY([A, B, D]) });
  await conditions("Site", () => fill("Value", "https://apple.example"), { is: [A], contains: [A], "does not contain": [B, C, D], "is not": [B, C, D], "starts with": [A], ...EMPTY([A]) });
  await conditions("Size", () => fill("Value", "2"), { "=": [B], "≠": [A, C, D], ">": [C], "≥": [B, C], "<": [A], "≤": [A, B], ...EMPTY([A, B, C]) });
  await conditions("Done", undefined, { is: [A, C] });
  await choose("Value", "Not checked");
  await names("not checked", [B, D]);
  const onDays = { is: [B], "is not": [A, C, D], "is before": [A], "is up to": [A, B], "is after": [C], "is from": [B, C], ...EMPTY([A, B, C]) };
  await conditions("When", undefined, onDays);
  await conditions("At", undefined, onDays);
  await choose("Property", "When");
  for (const [which, found] of [["Tomorrow", [C]], ["Yesterday", [A]], ["In 7 days", []], ["7 days ago", []], ["Today", [B]]]) {
    await choose("Which day", which);
    await names(which, found);
  }
  await choose("Which day", "Days from today");
  await fill("Days from today", "1");
  await names("one day from today", [C]);
  await choose("Which day", "A certain day");
  await names("this day", [B]);
  await conditions("State", pick("Done"), { "is any of": [B], "is none of": [A, C, D], ...EMPTY([B]) });
  await conditions("Tags", pick("sweet"), { "has any of": [A, B], "has all of": [A, B], "has none of": [C, D], "is exactly": [A], "is not exactly": [B, C, D], ...EMPTY([A, B, C]) });
  await conditions("Bed", pick("North"), { "has any of": [A, B], "has all of": [A, B], "has none of": [C, D], "is exactly": [A], "is not exactly": [B, C, D], ...EMPTY([A, B, C]) });
  await conditions("Who", () => choose("Who", "Whoever looks"), { "has any of": [A], "has all of": [A], "has none of": [B, C, D], "is exactly": [A], "is not exactly": [B, C, D], ...EMPTY([A]) });
  await conditions("Maker", () => choose("Who", "Whoever looks"), { "is any of": all, "is none of": [], ...EMPTY(all) });
  await conditions("Papers", undefined, EMPTY([A]));
  if (seen.length !== 70) throw new Error(`${seen.length} conditions were tried`);
  await press("Remove condition 1");
  await key("Escape");
  await names("all again", all);
  console.error("AXE reached the end of more");
}, { width: 2600, ...MOUSE });
