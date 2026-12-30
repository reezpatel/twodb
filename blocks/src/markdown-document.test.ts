import assert from "node:assert/strict";
import test from "node:test";
const { documentToMarkdown, markdownToDocument } = await import("./markdown-document.ts");

test("Markdown editor converts headings, formatting, and links", () => {
  const doc = markdownToDocument("# Release notes\n\nA **small** editor with [Tiptap](https://tiptap.dev).");
  assert.equal(doc.content?.[0]?.type, "heading");
  assert.equal(doc.content?.[1]?.content?.[1]?.marks?.[0]?.type, "bold");
  assert.equal(documentToMarkdown(doc), "# Release notes\n\nA **small** editor with [Tiptap](https://tiptap.dev).");
});

test("Markdown editor round-trips lists, quotes, rules, and code", () => {
  const text = "- First\n- Second **bold**\n\n1. One\n2. Two\n\n> A quote\n\n---\n\n```\nconst ready = true\n```";
  assert.equal(documentToMarkdown(markdownToDocument(text)), text);
});

test("Markdown editor keeps inline and nested formatting", () => {
  const doc = markdownToDocument("***Bold italic*** and ~~gone~~ with `code`.");
  assert.equal(documentToMarkdown(doc), "***Bold italic*** and ~~gone~~ with `code`.");
});

test("Markdown editor preserves empty content and escapes literal punctuation", () => {
  assert.equal(documentToMarkdown(markdownToDocument("")), "");
  const doc = markdownToDocument("A dot is not a list. 1 + 1");
  assert.equal(documentToMarkdown(doc), "A dot is not a list. 1 + 1");
});

test("Markdown editor keeps raw HTML inert and supports hard breaks", () => {
  const doc = markdownToDocument("<script>alert(1)</script>");
  assert.equal(doc.content?.[0]?.content?.[0]?.text, "<script>alert(1)</script>");
  const lines = markdownToDocument("First\\\nSecond");
  assert.equal(lines.content?.[0]?.content?.[1]?.type, "hardBreak");
  assert.equal(documentToMarkdown(lines), "First\\\nSecond");
});
