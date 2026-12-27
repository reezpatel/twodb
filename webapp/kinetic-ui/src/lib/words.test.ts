import assert from "node:assert/strict";
import { test } from "node:test";
import { bytes, duration } from "./words.ts";

test("how long and how large", () => {
  assert.deepEqual([0, 240, 3_250, 59_990, 60_000, 3_600_000, 7_500_000, 200_000_000].map(duration), ["0 ms", "240 ms", "3.2 s", "59 s", "1 min", "1 h", "2 h 5 min", "2 d"]);
  assert.deepEqual([5, 2048, 1_572_864].map(bytes), ["5 B", "2 KB", "1.5 MB"]);
});
