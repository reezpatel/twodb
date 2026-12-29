import assert from "node:assert/strict";
import test from "node:test";
import { composerHighlights, findCommandToken, findSourceTokens } from "./tokens.ts";

const sources = [{ id: "one", label: "app.ts" }, { id: "two", label: "app" }, { id: "space", label: "launch plan" }];
const commands = [{ id: "review", name: "review" }, { id: "explain", name: "explain" }];

test("highlights only exact known sources, including punctuation and repeated tokens", () => {
  assert.deepEqual(findSourceTokens("See @app.ts, @app and @app.ts. Not @unknown or @app.tsx", sources).map(({ start, end }) => [start, end]), [[4, 11], [13, 17], [22, 29]]);
  assert.deepEqual(findSourceTokens("@launch plan next", sources).map(({ source }) => source.id), ["space"]);
});

test("longest source label wins at the same position", () => {
  assert.equal(findSourceTokens("@app.ts", sources)[0]?.source.id, "one");
});

test("command highlighting requires a complete command at the start", () => {
  assert.deepEqual(findCommandToken("/review this", commands), { start: 0, end: 7 });
  assert.deepEqual(findCommandToken("/review\nthis", commands), { start: 0, end: 7 });
  assert.equal(findCommandToken(" /review this", commands), undefined);
  assert.equal(findCommandToken("/reviewing this", commands), undefined);
  assert.equal(findCommandToken("/unknown this", commands), undefined);
});

test("file and command ranges have distinct accent tones", () => {
  assert.deepEqual(composerHighlights("/review @app.ts", sources, commands), [{ start: 8, end: 15, tone: "info" }, { start: 0, end: 7, tone: "success" }]);
});

