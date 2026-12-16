import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { normalizePrefix } from "../repo/boards.js";

describe("board ticket prefixes", () => {
  it("normalizes valid prefixes", () => {
    assert.equal(normalizePrefix(" eng "), "ENG");
    assert.equal(normalizePrefix("ops2"), "OPS2");
  });
  it("rejects identifiers that cannot form a ticket reference", () => {
    for (const value of ["", "1ENG", "A-B", "ABCDEFGHIJK"]) assert.throws(() => normalizePrefix(value));
  });
});
