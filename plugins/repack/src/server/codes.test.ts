import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { CODE_ALPHABET, formatCode, normalizeCode, randomCode } from "./codes.js";
import { PlaceTree, type PlaceRow } from "./tree.js";
import { headerKey, parseCsv, toCsv } from "./csv.js";

describe("normalizeCode", () => {
  test("accepts display, lowercase, look-alikes, prefixes and deep links", () => {
    assert.equal(normalizeCode("k7q-m2x"), "K7QM2X");
    assert.equal(normalizeCode(" K7QM2X "), "K7QM2X");
    assert.equal(normalizeCode("TT:K7QM2X"), "K7QM2X");
    assert.equal(normalizeCode("RP:K7QM2X"), "K7QM2X");
    assert.equal(normalizeCode("https://x.test/repack#/c/K7QM2X"), "K7QM2X");
    assert.equal(normalizeCode("O1LK7Q"), "011K7Q");
  });
  test("rejects foreign barcodes", () => {
    assert.equal(normalizeCode("5901234123457"), null);
    assert.equal(normalizeCode("ABC"), null);
    assert.equal(normalizeCode("K7QM2U"), null);
  });
  test("random codes are valid and round-trip", () => {
    for (let i = 0; i < 200; i++) {
      const c = randomCode();
      assert.equal(c.length, 6);
      assert.ok([...c].every((ch) => CODE_ALPHABET.includes(ch)));
      assert.equal(normalizeCode(formatCode(c)), c);
    }
  });
});

const place = (id: string, name: string, parent: string | null): PlaceRow => ({
  id,
  workspace_id: "w",
  code: null,
  name,
  kind: "box",
  parent_id: parent,
  description: "",
  color: null,
  image_id: null,
  created_at: new Date(),
  updated_at: new Date(),
});

describe("PlaceTree", () => {
  const tree = new PlaceTree(
    [place("a", "Garage", null), place("b", "Shelf 2", "a"), place("c", "Box 10", "b"), place("d", "Box 9", "b")],
    [
      { location_id: "c", n: 3 },
      { location_id: "b", n: 1 },
    ],
  );
  test("paths, descendants, counts and natural ordering", () => {
    assert.equal(tree.pathText("c"), "Garage › Shelf 2 › Box 10");
    assert.deepEqual(tree.descendants("a").sort(), ["a", "b", "c", "d"]);
    assert.equal(tree.toDto(tree.byId.get("a")!).totalItemCount, 4);
    assert.deepEqual(
      tree.ordered().map((p) => p.name),
      ["Garage", "Shelf 2", "Box 9", "Box 10"],
    );
  });
});

describe("csv", () => {
  test("round-trips quotes, commas and newlines", () => {
    const rows = [
      ["Name", "Notes"],
      ["a,b", 'say "hi"\nthere'],
    ];
    assert.deepEqual(parseCsv(toCsv(rows)), rows);
  });
  test("header aliases", () => {
    assert.equal(headerKey("Min stock"), "minQuantity");
    assert.equal(headerKey("EAN"), "barcodes");
    assert.equal(headerKey("nope"), null);
  });
});
