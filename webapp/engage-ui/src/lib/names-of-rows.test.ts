import assert from "node:assert/strict";
import { test } from "node:test";
import { nameOfRow } from "./names-of-rows.ts";

test("what a row is called", () => {
  assert.equal(nameOfRow("engage__draft", { subject: " Lunch " }), "The draft “Lunch”");
  assert.equal(nameOfRow("engage__draft", { subject: "" }), "The draft");
  assert.equal(nameOfRow("engage__event", null), "The event");
  assert.equal(nameOfRow("engage__rule", { name: "x" }), "A rule");
  assert.equal(nameOfRow("other__thing", { name: "x" }), undefined);
});
