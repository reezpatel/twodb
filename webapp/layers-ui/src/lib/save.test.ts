import assert from "node:assert/strict";
import { test } from "node:test";
import { fileName } from "./save.ts";

test("names of files", () => {
  assert.equal(fileName("Checkout: how/why?", "svg"), "Checkout how why.svg");
  assert.equal(fileName("..", "png"), "Diagram.png");
  assert.equal(fileName("../../etc", "png").includes("/"), false);
});
