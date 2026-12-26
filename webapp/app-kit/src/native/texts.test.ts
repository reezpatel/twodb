import assert from "node:assert/strict";
import { test } from "node:test";
import type { Sync } from "./bridge.ts";
import { notesOf, removedText, syncLine, unsentText } from "./texts.ts";

const fine: Sync = {
  home: "h", offline: false, signed_out: false, problem: null, days_left: null, first: false, rows: null, last: 60_000, unsent: false, refused: 0, files_waiting: 0, files_no_space: 0, files_failed: 0, blocked: null, started_again: false,
};
const ids = (s: Partial<Sync>) => notesOf({ ...fine, ...s }).map((n) => n.id);

test("a normal sync says nothing, and neither does a missing network", () => {
  assert.deepEqual(ids({}), []);
  assert.deepEqual(ids({ offline: true, unsent: true, files_waiting: 2 }), []);
});
test("the most important comes first", () => {
  assert.deepEqual(ids({ signed_out: true, refused: 2, problem: "x", blocked: "paused", files_failed: 1, started_again: true }), ["signed_out", "refused", "files", "blocked", "problem", "started_again"]);
  // Also on the last day.
  assert.deepEqual(ids({ days_left: 0 }), ["days_left"]);
  assert.match(notesOf({ ...fine, days_left: 1 })[0]!.text, /In 1 day the/);
  assert.match(notesOf({ ...fine, files_no_space: 1, files_failed: 3 })[0]!.text, /^1 file waits because the workspace is full/);
  assert.equal(notesOf({ ...fine, files_no_space: 1, files_failed: 3 }).length, 1);
});
test("what is lost is said", () => {
  assert.equal(unsentText({ edits: true, files: 2 }), "changes and 2 files");
  assert.equal(unsentText({ edits: false, files: 1 }), "1 file");
  const gone = { is: "removed", home: "h", server: "s" } as const;
  assert.equal(removedText({ ...gone, why: "signed_out", unsent: { edits: false, files: 0 } }), undefined);
  assert.match(removedText({ ...gone, why: "access_removed", unsent: { edits: true, files: 0 } })!, /taken away.*Lost with it.*changes\.$/);
  assert.doesNotMatch(removedText({ ...gone, why: "away_too_long", unsent: { edits: false, files: 0 } })!, /Lost/);
});
test("one line about the sync", () => {
  const time = (at: number) => `at ${at}`;
  assert.equal(syncLine(fine, time), "Synced at 60000. Everything was sent.");
  assert.equal(syncLine({ ...fine, offline: true, unsent: true, files_waiting: 1 }, time), "Offline. Synced at 60000. Waiting to be sent: changes and 1 file.");
  assert.equal(syncLine({ ...fine, last: null, signed_out: true }, time), "Signed out. Not synced yet. Everything was sent.");
});
