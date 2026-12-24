import assert from "node:assert/strict";
import { test } from "node:test";
import { safeLink, withoutEntities } from "./links.ts";

test("only addresses of the web are links", () => {
  assert.equal(safeLink("https://example.com/a?b"), "https://example.com/a?b");
  assert.equal(safeLink("mailto:a@example.com"), "mailto:a@example.com");
  for (const odd of ["javascript:alert(1)", " JaVaScript:alert(1)", "java\nscript:alert(1)", "data:text/html,x", "file:///etc/passwd", "//example.com", "/TT-1", "", "x"]) assert.equal(safeLink(odd), undefined, odd);
});
test("names of letters", () => {
  assert.equal(withoutEntities("a &amp; b &lt;b&gt; &#233;&#xE9; &nope; &#0; &#xD800;"), "a & b <b> éé &nope; \ufffd \ufffd");
});
