import assert from "node:assert/strict";
import { test } from "node:test";
import { checkAppendOnly, checkMonotonic, parseMigrationKeys } from "./check-migrations.mjs";

const src = (keys) => keys.map((k) => `"${k}": Effect.gen(function* () { yield* sql\`select 1\`; })`).join("\n");

test("parses keys in declaration order", () => {
  const keys = parseMigrationKeys(src(["0001_a", "0002_b", "0010_c"]));
  assert.deepEqual(keys.map((k) => k.key), ["0001_a", "0002_b", "0010_c"]);
  assert.equal(keys[2].seq, 10);
});

test("monotonic: increasing passes", () => {
  assert.deepEqual(checkMonotonic("f", parseMigrationKeys(src(["0001_a", "0002_b"]))), []);
});

test("monotonic: out of order fails", () => {
  const errors = checkMonotonic("f", parseMigrationKeys(src(["0002_b", "0001_a"])));
  assert.equal(errors.length, 1);
  assert.match(errors[0], /not in increasing order/);
});

test("append-only: pure append passes", () => {
  const prev = parseMigrationKeys(src(["0001_a", "0002_b"]));
  const next = parseMigrationKeys(src(["0001_a", "0002_b", "0003_c"]));
  assert.deepEqual(checkAppendOnly("f", prev, next), []);
});

test("append-only: renaming an id fails (the decode incident)", () => {
  // Previous release had 0005_drop_mcp_server; the refactor renamed it 0006 and
  // inserted a new 0005_session_activity ahead of it.
  const prev = parseMigrationKeys(src(["0001_a", "0002_b", "0003_c", "0004_d", "0005_drop_mcp_server"]));
  const next = parseMigrationKeys(src(["0001_a", "0002_b", "0003_c", "0004_d", "0005_session_activity", "0006_drop_mcp_server"]));
  const errors = checkAppendOnly("f", prev, next);
  assert.ok(errors.some((e) => /id 5 changed name "drop_mcp_server" -> "session_activity"/.test(e)), JSON.stringify(errors));
});

test("append-only: inserting ahead of max id fails", () => {
  const prev = parseMigrationKeys(src(["0001_a", "0003_c"]));
  const next = parseMigrationKeys(src(["0001_a", "0002_new", "0003_c"]));
  const errors = checkAppendOnly("f", prev, next);
  assert.ok(errors.some((e) => /inserting ahead/.test(e)), JSON.stringify(errors));
});

test("append-only: removing a migration fails", () => {
  const prev = parseMigrationKeys(src(["0001_a", "0002_b"]));
  const next = parseMigrationKeys(src(["0001_a"]));
  const errors = checkAppendOnly("f", prev, next);
  assert.ok(errors.some((e) => /removed\/renumbered/.test(e)), JSON.stringify(errors));
});

