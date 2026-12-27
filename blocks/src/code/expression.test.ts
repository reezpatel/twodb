import assert from "node:assert/strict";
import { test } from "node:test";
import { fitting, piecesOf, putPath, wordAt } from "./expression.ts";

const marked = (t: string) => piecesOf(t).map((p) => (p.code ? `<${p.text}${p.open ? "?" : ""}>` : p.text)).join("");
/** `|` is the cursor. */
const at = (t: string) => wordAt(t.replace("|", ""), t.indexOf("|"))?.text;
const put = (t: string, path: string) => {
  const r = putPath(t.replace("|", ""), t.indexOf("|"), path);
  return `${r.text.slice(0, r.cursor)}|${r.text.slice(r.cursor)}`;
};

test("finding expressions", () => {
  assert.equal(marked("Hi {{ a }}, {{ b }}!"), "Hi <{{ a }}>, <{{ b }}>!");
  assert.equal(marked('{{ "}}" }}x'), '<{{ "}}" }}>x');
  assert.equal(marked("a {{ b"), "a <{{ b?>");
  assert.equal(marked("{{ a {{ b }}"), "<{{ a ?><{{ b }}>");
  assert.equal(marked("{ a }"), "{ a }");
  assert.equal(marked(""), "");
});
test("the word at the cursor", () => {
  assert.equal(at("{{ ste|"), "ste");
  assert.equal(at("{{ steps.a[0].b| }}"), "steps.a[0].b");
  assert.equal(at("{{ | }}"), "");
  assert.equal(at("ste| {{ a }}"), undefined);
  assert.equal(at("{{ a }}|"), undefined);
  assert.equal(at('{{ "ste| }}'), undefined);
  assert.equal(at("{{ a + b|"), "b");
});
test("no paths behind a filter", () => {
  const t = "{{ a | up }}";
  assert.equal(wordAt(t, t.indexOf("up") + 2), undefined);
});
test("putting a path in", () => {
  assert.equal(put("Hi |!", "a.b"), "Hi {{ a.b }}|!");
  assert.equal(put("{{|", "a.b"), "{{ a.b }}|");
  assert.equal(put("{{ st|", "steps.x"), "{{ steps.x }}|");
  assert.equal(put("{{ st|ep }} x", "steps.x"), "{{ steps.x| }} x");
  assert.equal(put("{{|}}", "a"), "{{ a| }}");
  assert.equal(put("{{ st| and {{ b }}", "a"), "{{ a }}|and {{ b }}");
});
test("which fit", () => {
  const all = ["steps.mail.from", "trigger.mail", "email", "mail"].map((path) => ({ path }));
  assert.deepEqual(fitting(all, "mail").map((s) => s.path), ["mail", "steps.mail.from", "trigger.mail", "email"]);
  assert.equal(fitting(all, "zz").length, 0);
});
