import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { derivePrefix } from "../routes/boards/CreateBoardDialog.js";

describe("board creation", () => {
  it("derives useful prefixes without coupling creation to templates", () => {
    assert.equal(derivePrefix("Engineering"), "ENGINEERIN");
    assert.equal(derivePrefix("Customer Support"), "CS");
    assert.equal(derivePrefix("123"), "");
  });
});
