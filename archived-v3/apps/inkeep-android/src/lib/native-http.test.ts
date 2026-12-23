import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeNativeChunks } from "./native-http";

test("native HTTP chunks preserve multi-chunk JSON and embedded zero bytes", () => {
  const first = new TextEncoder().encode('{"bookmarks":[{"title":"before');
  const middle = new Uint8Array([0, ...new TextEncoder().encode('after","url":"https://example.com"}]}')]);
  assert.deepEqual(decodeNativeChunks([first, middle]), `{"bookmarks":[{"title":"before\u0000after","url":"https://example.com"}]}`);
});

test("native HTTP chunks preserve non-ASCII bookmark titles across boundaries", () => {
  const bytes = new TextEncoder().encode('{"title":"Holistic AI – 日本語"}');
  const decoded = decodeNativeChunks([bytes.slice(0, 15), bytes.slice(15, 24), bytes.slice(24)]);
  assert.equal(JSON.parse(decoded).title, "Holistic AI – 日本語");
});
