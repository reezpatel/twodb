// Writing a page of Folio with a real keyboard and the real server. Started by folio.rs.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { browser } from "./browser.mjs";
import { ALT, CTRL, folioTools, MOUSE, SHIFT } from "./folio_tools.mjs";

/** A picture of one color, large enough to be made smaller by the server. */
export function png(width = 900, height = 600) {
  const table = Array.from({ length: 256 }, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]); const out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head.set([8, 2, 0, 0, 0], 8);
  const line = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from([60, 120, 90]))]);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.concat(Array(height).fill(line)))), chunk("IEND", Buffer.alloc(0))]);
}

await browser(async (b) => {
  const t = folioTools(b);
  const { cdp, run, until, see, gone, wait, same, untilSame, press, has, hasNot, call, key, write, saved, shown, into, isSaved, untilSaved, newPage, go, paste, pageId, text, box, dragTo, never } = t;
  await t.signUp();
  await b.open("/folio");
  await see("No page yet");

  // The title, and on into the text.
  const page = await newPage("Garden");
  await key("Enter");
  await write("# Beds\nSow **peas** and `beans` *soon* now\n- one\ntwo\n");
  await key("Tab");
  await write("deep\n");
  await key("Tab", SHIFT);
  await write("\n[] rake\nwater\n\n1. first\nsecond\n\n>> more\nhidden\n\n");
  await write("```\nlet a;\n  b\n\n\n---last");
  const all = ["heading:# Beds", "text:Sow {bold peas} and {code beans} {italic soon} now", "bullet:one", "bullet:two", "  bullet:deep", "todo:[ ] rake", "todo:[ ] water", "number:first", "number:second", "toggle:more", "  text:hidden", "code:let a;\n  b", "divider:", "text:last"];
  await untilSaved("the page as it was typed", all);
  await isSaved();
  same("its name", (await call("folio.page.get", { id: page })).page.title, "Garden");
  await go(page);
  // A toggle is closed when a page is opened, so what is in it is not seen.
  await untilSame("the same after loading", async () => (await shown()).length, all.length - 1);
  same("the name of the page", await t.value("Title"), "Garden");
  await untilSame("numbers", () => run(`[...document.querySelectorAll("[data-slot=page-editor] [role=textbox] > *")].map((e) => e.innerText.trim().match(/^(\\d+)\\.?\\s/)?.[1]).filter(Boolean)`), ["1", "2"]);

  // Splitting and joining, in the middle of a word.
  await into(1);
  for (let i = 0; i < 6; i++) await key("ArrowLeft");
  await key("Enter");
  await untilSaved("split", [all[0], "text:Sow {bold peas} and {code beans} {italic so}", "text:{italic on} now", ...all.slice(2)]);
  await key("Backspace");
  await untilSaved("joined", all);
  // Undo takes back one thing after the other, and redo brings it back.
  await into(2);
  await write(" more");
  await untilSaved("more", all.with(2, "bullet:one more"));
  await key("z", CTRL);
  await untilSaved("undone", all);
  await key("z", CTRL | SHIFT);
  await untilSaved("done again", all.with(2, "bullet:one more"));
  await key("z", CTRL);

  // Tick with the mouse, and with the keyboard.
  await t.click("the box", `document.querySelector("[data-slot=page-editor] [role=checkbox]")`);
  await untilSaved("ticked", all.with(5, "todo:[x] rake"));
  await into(6);
  await key("Enter", CTRL);
  await untilSaved("ticked with the keyboard", all.with(5, "todo:[x] rake").with(6, "todo:[x] water"));

  // The menu of `/`, by the keyboard. Escape leaves what was typed.
  await into(12); // the last line, as one is hidden
  await key("Enter");
  await write("/call");
  await see("Callout");
  await key("Enter");
  await write("Careful");
  await untilSame("a callout", async () => (await saved()).at(-1), "callout:Careful");
  await key("Enter");
  await write("/head");
  await until("the choices", `document.querySelectorAll("[role=option]").length === 3`);
  await key("Escape");
  await write("!");
  await untilSame("only text", async () => (await saved()).at(-1), "text:/head!");

  // A link to a page that does not exist yet, with `@`, and to one that does, with `[[`.
  await key("Enter");
  await write("See @Shed");
  await see("New page “Shed”");
  await key("Enter");
  await until("the link", `[...document.querySelectorAll("[data-slot=page-editor] a")].some((a) => a.textContent === "Shed")`);
  await write("too [[She");
  await until("the page to be found", `[...document.querySelectorAll("[role=option]")].some((o) => o.getAttribute("aria-label") === "Shed")`);
  await key("Enter");
  await untilSame("two links", async () => (await saved()).at(-1), "text:See @ too @ ");
  await untilSame("in the tree", () => t.treeOf(), ["Garden"]);
  // Renamed there, it has its new name here. And it knows where it is linked from.
  await t.click("the link", `[...document.querySelectorAll("[data-slot=page-editor] a")].find((a) => a.textContent === "Shed")`);
  await until("the other page", `document.querySelector("[aria-label=Title]")?.value === "Shed"`);
  await see("Linked from");
  await t.fill("Title", "Tool shed");
  await isSaved();
  await run("history.back()");
  await until("the new name in the text", `[...document.querySelectorAll("[data-slot=page-editor] a")].filter((a) => a.textContent === "Tool shed").length === 2`);
  await untilSame("in the menu", () => t.treeOf(), ["Garden", "Tool shed"]);

  // Bold and a link by the bar and by the keyboard.
  const marks = await newPage("Marks");
  await key("Enter");
  await write("plain words");
  await key("ArrowLeft", SHIFT | CTRL);
  await key("b", CTRL);
  await untilSaved("bold", ["text:plain {bold words}"]);
  await until("the bar", `!!t`.replace("t", `document.querySelector("[role=toolbar] [aria-label^=Bold]")`));
  await key("k", CTRL);
  await until("a field for the link", `document.activeElement?.tagName === "INPUT"`);
  await cdp("Input.insertText", { text: "example.org/a" });
  await key("Enter");
  await untilSaved("a link", ["text:plain {bold,https://example.org/a words}"]);
  // An address that could run a program is no link.
  await key("k", CTRL);
  await until("the field again", `document.activeElement?.tagName === "INPUT"`);
  await key("a", CTRL);
  await cdp("Input.insertText", { text: "javascript:alert(1)" });
  await key("Enter");
  await wait(900);
  same("not that one", (await saved())[0].includes("javascript"), false);
  await key("Escape");

  // Paste: from a website, from Markdown, and plain text in the middle of a line.
  await newPage("Pasted");
  await key("Enter");
  await paste({ "text/html": `<h2>Plan</h2><p>First <b>bold</b> <a href="https://a.example">site</a></p><ul><li>a<ul><li>b</li></ul></li></ul><script>alert(1)</script><pre><code class="language-js">x = 1</code></pre>`, "text/plain": "Plan" });
  await untilSaved("from a website", ["heading:## Plan", "text:First {bold bold} {https://a.example site}", "bullet:a", "  bullet:b", "code:x = 1"]);
  const md = await newPage("Markdown");
  await key("Enter");
  await paste({ "text/plain": "# One\n\n- [x] done\n- [ ] open\n\n> quoted\n\n1. a\n2. b\n\n```js\ny\n```" });
  await untilSaved("from Markdown", ["heading:# One", "todo:[x] done", "todo:[ ] open", "quote:quoted", "number:a", "number:b", "code:y"]);
  // Copied and pasted here, everything stays as it is; with other ids.
  await into(0);
  await key("a", CTRL);
  await key("a", CTRL);
  const copied = await run(`(() => { const d = new DataTransfer(); document.activeElement.dispatchEvent(new ClipboardEvent("copy", { clipboardData: d, bubbles: true, cancelable: true })); return Object.fromEntries([...d.types].map((k) => [k, d.getData(k)])); })()`);
  same("Markdown for others", copied["text/plain"].startsWith("# One"), true);
  await newPage("Copy");
  await key("Enter");
  await paste(copied);
  await untilSaved("pasted here", ["heading:# One", "todo:[x] done", "todo:[ ] open", "quote:quoted", "number:a", "number:b", "code:y"]);

  // Blocks as a whole: with the keyboard alone, and with the handle.
  const moving = await newPage("Moving");
  await key("Enter");
  await write("a\nb\nc\nd");
  await key("ArrowUp", CTRL | SHIFT);
  await untilSaved("moved up", ["text:a", "text:b", "text:d", "text:c"]);
  await key("Escape");
  await key("ArrowDown", SHIFT);
  await until("two marked blocks", `document.querySelectorAll("[data-marked]").length === 2`);
  await key("Tab");
  await untilSaved("moved in", ["text:a", "text:b", "  text:d", "  text:c"]);
  await key("d", CTRL);
  await untilSaved("copied", ["text:a", "text:b", "  text:d", "  text:c", "  text:d", "  text:c"]);
  await key("Delete");
  await untilSaved("deleted", ["text:a", "text:b", "  text:d", "  text:c"]);
  await key("z", CTRL);
  await untilSaved("back", ["text:a", "text:b", "  text:d", "  text:c", "  text:d", "  text:c"]);
  await key("z", CTRL);
  await key("z", CTRL);
  await untilSaved("before moving in", ["text:a", "text:b", "text:d", "text:c"]);
  // The menu of a block, with the keyboard.
  await into(1);
  await key("/", CTRL);
  await press("Turn into", "[role=menuitem]");
  await press("Quote", "[role=menuitem]");
  await untilSaved("a quote", ["text:a", "quote:b", "text:d", "text:c"]);
  // Dragged by its handle: to the end, and one step in.
  const line = await box(text(0));
  await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: line.left + 40, y: line.y });
  await until("the handle", `!!document.querySelector('[aria-label="Options of this block"]')?.checkVisibility()`);
  await wait(100);
  const [grip, end] = [await box(`document.querySelector('[aria-label="Options of this block"]')`), await box(text(3))];
  await dragTo(grip, { x: grip.x + 30, y: end.bottom - 3 });
  await untilSaved("dragged", ["quote:b", "text:d", "text:c", "  text:a"]);

  // A picture and a file.
  const files = await newPage("Files");
  await key("Enter");
  const folder = mkdtempSync(join(tmpdir(), "folio-"));
  writeFileSync(join(folder, "bed.png"), png());
  writeFileSync(join(folder, "list.csv"), "a,b\n1,2\n");
  await write("/pic");
  await see("Picture");
  await cdp("Page.setInterceptFileChooserDialog", { enabled: true });
  const chosen = new Promise((ok) => b.on("Page.fileChooserOpened", ok));
  await key("Enter");
  const { backendNodeId } = await chosen;
  await cdp("DOM.setFileInputFiles", { files: [join(folder, "bed.png"), join(folder, "list.csv")], backendNodeId });
  await untilSame("both files", async () => (await saved()).filter((l) => !l.endsWith("text:")), ["image:bed.png", "file:list.csv"]);
  await has("Save list.csv");
  await isSaved();
  await go(files);
  await until("the picture from the storage", `document.querySelector("[data-slot=page-picture] img")?.naturalWidth > 100`);
  await run(`document.querySelector('[aria-label="Width of bed.png"]').focus()`);
  await key("ArrowLeft");
  await key("ArrowLeft");
  await untilSame("smaller", async () => (await call("folio.page.get", { id: files })).blocks.find((x) => x.kind === "image").content.width, 90);

  // Leaving at once does not lose the last letters.
  await go(md);
  await into(0);
  await write("!!");
  await t.click("another page", `${t.row("Garden")}?.querySelector("[data-row-open]")`);
  await until("the other page", `document.querySelector("[aria-label=Title]")?.value === "Garden"`);
  await untilSame("the last letters", async () => (await saved(md))[0], "heading:# One!!");

  // Without a network: it says so, keeps what is written, and saves it later. The browser asks before leaving.
  await go(moving);
  await into(0);
  await cdp("Network.enable");
  await cdp("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await write(" offline");
  await see("Not saved: No connection");
  b.asked.length = 0;
  await cdp("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await untilSame("saved later", async () => (await saved(moving))[0], "quote:b offline");
  await isSaved();
  await write("x");
  await b.open("/folio");
  same("asked before leaving", b.asked, ["beforeunload"]);
}, { width: 1280, ...MOUSE });
