import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanBlock, cleanText, headingsOf, sameBlock, sameContent, shownDepths, typedAddress, type PageBlock, type Piece } from "./content.ts";
import { blocksToDoc, docToBlocks, touchedBetween } from "./convert.ts";
import { inOrder } from "./order.ts";
import { pageSchema as s } from "./schema.ts";
import { random, randomBlocks } from "./random.ts";

test("the same text is always the same pieces", () => {
  const odd = [{ text: "a", marks: ["italic", "bold"] }, { text: "b", marks: ["bold", "italic", "italic"] }, { text: "" }, { text: "c\nd" }, { text: "e", link: "javascript:alert(1)", marks: [] }, { page: "p" }, { break: true }, { odd: 1 }, 7] as unknown as Piece[];
  const clean: Piece[] = [{ text: "ab", marks: ["bold", "italic"] }, { text: "c" }, { break: true }, { text: "de" }, { page: "p" }, { break: true }];
  assert.deepEqual(cleanText(odd), clean);
  assert.deepEqual(cleanText(clean), clean);
  assert.deepEqual(cleanText("text"), []);
  assert.deepEqual(cleanText([{ text: "a", link: "https://a.b" }, { text: "b", link: "https://a.b" }, { text: "c", link: "https://a.c" }]), [{ text: "ab", link: "https://a.b" }, { text: "c", link: "https://a.c" }]);
});

test("every block of the contract goes into the document and comes back the same", () => {
  const text: Piece[] = [{ text: "Hi ", marks: ["bold", "italic", "underline", "strike", "code"], link: "https://a.b/c?d#e" }, { page: "01P" }, { break: true }, { break: true }, { text: " 👋🏽 " }];
  const blocks: PageBlock[] = [
    ...["text", "bullet", "number", "toggle", "quote"].map((kind, i) => ({ id: "a" + i, kind, depth: i, content: { text } })),
    { id: "b", kind: "heading", depth: 0, content: { text, level: 3 } },
    { id: "c", kind: "todo", depth: 8, content: { text, done: true } },
    { id: "d", kind: "callout", depth: 0, content: { text: [], icon: "🔥" } },
    { id: "e", kind: "code", depth: 0, content: { code: "let a;\n\n\tb  \n", language: "rust" } },
    { id: "f", kind: "code", depth: 0, content: { code: "", language: "" } },
    { id: "g", kind: "divider", depth: 0, content: {} },
    { id: "h", kind: "image", depth: 1, content: { file: "01F", name: "a.png", width: 50 } },
    { id: "i", kind: "file", depth: 0, content: { file: "01F", name: "a.pdf" } },
    { id: "j", kind: "page", depth: 0, content: { page: "01P" } },
    { id: "k", kind: "database", depth: 0, content: { database: "01D", view: "01V" } },
    { id: "l", kind: "sql", depth: 0, content: { sql: "SELECT 1", title: "" } },
    { id: "m", kind: "of a later version", depth: 0, content: { any: [1, { b: null }] } },
  ];
  const doc = blocksToDoc(s, blocks);
  doc.check();
  assert.deepEqual(docToBlocks(doc), blocks);
  assert.deepEqual(docToBlocks(s.nodeFromJSON(JSON.parse(JSON.stringify(doc)))), blocks);
  for (let i = 0; i < 300; i++) {
    const r = random(i);
    const some = randomBlocks(r, 1 + Math.floor(r() * 12)).map(cleanBlock);
    assert.deepEqual(docToBlocks(blocksToDoc(s, some)), some, `seed ${i}`);
  }
});

test("a change is found by what it is, not by how it is written", () => {
  const a: PageBlock = { id: "a", kind: "todo", depth: 0, content: { text: [{ text: "a" }, { text: "b" }], done: false } };
  assert.ok(sameContent(a, { ...a, content: { done: false, text: [{ marks: [], text: "ab" }] } }));
  assert.ok(sameContent({ ...a, kind: "database", content: { database: "x", view: undefined } }, { ...a, kind: "database", content: { database: "x" } }));
  assert.ok(!sameContent(a, { ...a, content: { ...a.content, done: true } }));
  assert.ok(!sameContent(a, { ...a, kind: "text" }));
  assert.ok(!sameBlock(a, { ...a, depth: 1 }));
});

test("what one step has touched", () => {
  const line = (id: string, text: string, depth = 0): PageBlock => ({ id, kind: "text", depth, content: { text: [{ text }] } });
  const doc = (...b: PageBlock[]) => blocksToDoc(s, b);
  const [a, b, c] = [line("a", "one"), line("b", "two"), line("c", "three")];
  const none = { added: [], deleted: [], edited: [], together: [] };
  assert.deepEqual(touchedBetween(doc(a, b, c), doc(a, b, c)), none);
  assert.deepEqual(touchedBetween(doc(a, b, c), doc(a, line("b", "two!"), c)), { ...none, edited: ["b"] });
  assert.deepEqual(touchedBetween(doc(a, b, c), doc(a, line("b", "t"), line("n", "wo"), c)), { added: ["n"], deleted: [], edited: ["b"], together: ["b", "n"] }, "split");
  assert.deepEqual(touchedBetween(doc(a, b, c), doc(line("a", "onetwo"), c)), { added: [], deleted: ["b"], edited: ["a"], together: ["a", "b"] }, "joined");
  assert.deepEqual(touchedBetween(doc(a, b, c), doc(a, line("b", "two", 1), line("c", "three", 1))), { ...none, edited: ["b", "c"] }, "a depth is saved alone");
  assert.deepEqual(touchedBetween(doc(a, b, c), doc(c, a, b)), none, "an order is no edit");
});

test("numbers, depths, headings, addresses", () => {
  assert.deepEqual(shownDepths([3, 1, 4, 2, 0, 2].map((depth) => ({ depth }))), [0, 1, 2, 2, 0, 1]);
  assert.deepEqual([...inOrder([5, 1, 2, undefined, 9, 3, 4], (a, b) => a - b)].sort(), [1, 2, 5, 6]);
  assert.deepEqual([...inOrder([1, 1, 2], (a, b) => a - b)].length, 2);
  assert.deepEqual(headingsOf([{ id: "a", kind: "heading", depth: 0, content: { text: [{ text: "To " }, { page: "p" }], level: 2 } }, { id: "b", kind: "heading", depth: 0, content: { text: [], level: 1 } }], () => "Home"), [{ id: "a", level: 2, text: "To Home" }]);
  assert.deepEqual(["example.com", "https://a.b", "a@b.co", "tel:+49", "javascript:x", "java script", "data:text/html,x", "localhost:80", ""].map(typedAddress), ["https://example.com", "https://a.b", "mailto:a@b.co", "tel:+49", undefined, undefined, undefined, "https://localhost:80", undefined]);
});
