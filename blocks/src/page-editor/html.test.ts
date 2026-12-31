import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanBlock, shownDepths, type PageBlock } from "./content.ts";
import { blocksToHtml, blocksToMarkdown, copied, fromCopied, linesToBlocks, looksLikeMarkdown, markdownToBlocks, type PageNames } from "./html.ts";
import { random, randomBlocks } from "./random.ts";

let last = 0;
const fresh = () => `f${++last}`;
const names: PageNames = { titleOf: (p) => "Page " + p, addressOf: (p) => "https://t.db/folio/s/p/" + p };
const b = (kind: string, content: Record<string, unknown> | string, depth = 0): PageBlock => cleanBlock({ id: fresh(), kind, depth, content: typeof content === "string" ? { text: content ? [{ text: content }] : [] } : content });
const bare = (all: PageBlock[]) => all.map(({ kind, depth, content }) => ({ kind, depth, content }));

test("Markdown becomes blocks, a list inside of a list only a depth", () => {
  const text = "# One **two**\nline 1\nline 2\n\n- a\n  - b `c`\n    text\n- [x] done\n- [ ] open\n\n3. three\n4. four\n\n> quote\n\n```js\nlet a = 1 < 2;\n```\n---\n[site](https://a.b) [bad](javascript:x) <b>html</b> &amp; ![pic](https://a.b/c.png)\n\n| a | b |\n|---|---|\n| 1 | 2 |\n";
  assert.deepEqual(bare(markdownToBlocks(text, fresh)), bare([
    b("heading", { text: [{ text: "One " }, { text: "two", marks: ["bold"] }], level: 1 }),
    b("text", { text: [{ text: "line 1" }, { break: true }, { text: "line 2" }] }),
    b("bullet", "a"),
    b("bullet", { text: [{ text: "b " }, { text: "c", marks: ["code"] }, { break: true }, { text: "text" }] }, 1),
    b("todo", { text: [{ text: "done" }], done: true }),
    b("todo", "open"),
    b("number", "three"), b("number", "four"),
    b("quote", "quote"),
    b("code", { code: "let a = 1 < 2;", language: "js" }),
    b("divider", {}),
    b("text", { text: [{ text: "site", link: "https://a.b" }, { text: " bad <b>html</b> & " }, { text: "pic", link: "https://a.b/c.png" }] }),
    b("text", "a | b"), b("text", "1 | 2"),
  ]));
  assert.ok(looksLikeMarkdown("a\n- b") && looksLikeMarkdown("a **b** c") && !looksLikeMarkdown("a - b * c\nhttps://a.b"));
  assert.deepEqual(bare(markdownToBlocks("### three\n#### four\n##### five\n###### six\nnormal", fresh)), bare([
    b("heading", { text: [{ text: "three" }], level: 3 }),
    b("heading", { text: [{ text: "four" }], level: 4 }),
    b("heading", { text: [{ text: "five" }], level: 4 }),
    b("heading", { text: [{ text: "six" }], level: 4 }),
    b("text", { text: [{ text: "normal" }] }),
  ]));
  assert.deepEqual(bare(markdownToBlocks(blocksToMarkdown([b("heading", { text: [{ text: "four" }], level: 4 })], names), fresh)), bare([b("heading", { text: [{ text: "four" }], level: 4 })]));
  assert.deepEqual(linesToBlocks("a\r\n\r\n # b", fresh).map((x) => x.content), [{ text: [{ text: "a" }] }, { text: [{ text: " # b" }] }]);
});

test("Markdown out and in again gives the same", () => {
  const all = [b("heading", { text: [{ text: "Title" }], level: 2 }), b("bullet", "a"), b("bullet", "b", 1), b("todo", { text: [{ text: "c", marks: ["bold"] }], done: true }, 2), b("bullet", "d"), b("text", "x"), b("number", "1"), b("number", "2"), b("code", { code: "a\n  b", language: "rust" }), b("quote", "q"), b("divider", {}), b("text", { text: [{ text: "l", link: "https://a.b" }, { break: true }, { text: "i", marks: ["italic"] }] })];
  assert.deepEqual(bare(markdownToBlocks(blocksToMarkdown(all, names), fresh)), bare(all));
  assert.match(blocksToMarkdown([b("text", { text: [{ page: "p" }] })], names), /^\[Page p\]\(https:\/\/t\.db\/folio\/s\/p\/p\)$/);
});

test("HTML for other programs has real lists, and nothing of the text becomes HTML", () => {
  assert.equal(blocksToHtml([b("bullet", "a"), b("bullet", "b", 1), b("number", "c", 1), b("bullet", "d"), b("text", "<i>&")], names), "<ul><li>a<ul><li>b</li></ul><ol><li>c</li></ol></li><li>d</li></ul><p>&lt;i&gt;&amp;</p>");
  for (let i = 0; i < 200; i++) {
    const r = random(i);
    const html = blocksToHtml(randomBlocks(r, 8), names);
    const open: string[] = [];
    for (const [, close, tag] of html.matchAll(/<(\/?)([a-z0-9]+)[^>]*>/g)) {
      if (["br", "hr"].includes(tag!)) continue;
      if (close) assert.equal(open.pop(), tag, html);
      else open.push(tag!);
    }
    assert.equal(open.length, 0);
  }
});

test("into another space: links to pages become web links, databases and files stay behind", () => {
  const all = [b("text", { text: [{ text: "see " }, { page: "p" }] }, 1), b("page", { page: "q" }), b("database", { database: "d" }), b("image", { file: "f", name: "a.png" }), b("odd", { x: 1 })];
  const c = JSON.parse(JSON.stringify(copied(all, names, "one", "page")));
  const same = fromCopied(c, "one", "page", fresh);
  assert.deepEqual([bare(same.blocks), same.left], [bare(all.slice(0, 4)), 1]);
  assert.ok(same.blocks.every((x, i) => x.id !== all[i]!.id));
  assert.deepEqual(fromCopied(c, "one", "other", fresh).blocks.map((x) => x.kind), ["text", "page", "database"]);
  const other = fromCopied(c, "two", "page", fresh);
  assert.deepEqual([bare(other.blocks), other.left], [bare([b("text", { text: [{ text: "see " }, { text: "Page p", link: "https://t.db/folio/s/p/p" }] }, 1), b("text", { text: [{ text: "Page q", link: "https://t.db/folio/s/p/q" }] })]), 3]);
  assert.deepEqual(fromCopied({ origin: "x", page: "", blocks: 7 as never, pages: {} }, "x", "", fresh), { blocks: [], left: 0 });
  assert.deepEqual(shownDepths(other.blocks), [0, 0]);
});
