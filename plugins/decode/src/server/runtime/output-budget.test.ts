import assert from "node:assert/strict";
import { test } from "node:test";
import { FALLBACK_OUTPUT_TOKENS, MIN_OUTPUT_TOKENS, estimateTokens, outputBudget } from "./output-budget.js";

test("the provider's output cap wins, even when the window has room for more", () => {
  // A 200k window with a small prompt would allow ~190k; the provider says 8k.
  assert.equal(outputBudget({ outputCap: 8_192, contextWindow: 200_000, promptTokens: 10_000 }), 8_192);
  // Reasoning models often cap much lower.
  assert.equal(outputBudget({ outputCap: 4_096, contextWindow: 128_000, promptTokens: 1_000 }), 4_096);
});

test("with no output cap, the window minus the prompt is the budget", () => {
  assert.equal(outputBudget({ outputCap: null, contextWindow: 128_000, promptTokens: 100_000 }), 28_000);
  assert.equal(outputBudget({ outputCap: null, contextWindow: 32_000, promptTokens: 0 }), 32_000);
});

test("a nearly-full window still gets a usable answer instead of a negative or tiny budget", () => {
  assert.equal(outputBudget({ outputCap: null, contextWindow: 8_000, promptTokens: 7_900 }), MIN_OUTPUT_TOKENS);
  assert.equal(outputBudget({ outputCap: null, contextWindow: 8_000, promptTokens: 9_999 }), MIN_OUTPUT_TOKENS, "prompt over the window");
  // The floor never overrides a smaller provider cap — that would be rejected upstream.
  assert.equal(outputBudget({ outputCap: 512, contextWindow: 8_000, promptTokens: 7_999 }), 512);
});

test("unknown model data falls back to a sane default rather than 0 or Infinity", () => {
  assert.equal(outputBudget({ outputCap: null, contextWindow: null, promptTokens: 1_000 }), FALLBACK_OUTPUT_TOKENS);
  assert.equal(outputBudget({ outputCap: 0, contextWindow: 0, promptTokens: 0 }), FALLBACK_OUTPUT_TOKENS, "0/negative caps mean unknown");
  assert.equal(outputBudget({ outputCap: Number.NaN, contextWindow: -1, promptTokens: Number.NaN }), FALLBACK_OUTPUT_TOKENS);
  // A cap alone is enough to answer with.
  assert.equal(outputBudget({ outputCap: 16_000, contextWindow: null, promptTokens: 5 }), 16_000);
  // A window alone is enough too.
  assert.equal(outputBudget({ outputCap: null, contextWindow: 100_000, promptTokens: 20_000 }), 80_000);
});

test("the budget is a whole number and never below 1", () => {
  assert.ok(Number.isInteger(outputBudget({ outputCap: null, contextWindow: 10_000, promptTokens: 3_333.7 })));
  assert.ok(outputBudget({ outputCap: null, contextWindow: 2, promptTokens: 100 }) >= 1);
});

test("token estimate is ~4 chars per token, and never negative", () => {
  assert.equal(estimateTokens(0), 0);
  assert.equal(estimateTokens(4), 1);
  assert.equal(estimateTokens(5), 2);
  assert.equal(estimateTokens(-100), 0);
});

