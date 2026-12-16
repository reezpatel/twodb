import assert from "node:assert/strict";
import { test } from "node:test";
import { FALLBACK_OUTPUT_TOKENS, MIN_OUTPUT_TOKENS, SUMMARY_OUTPUT_FLOOR, estimateTokens, fitTranscript, outputBudget, summaryOutputBudget } from "./output-budget.js";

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


// --- transcript fitting -----------------------------------------------------

test("a transcript that fits the window is passed through untouched", () => {
  const transcript = "user: hello\nassistant: hi";
  const fit = fitTranscript({ transcript, contextWindow: 128_000, systemTokens: 100, outputTokens: 2_000 });
  assert.equal(fit.trimmed, false);
  assert.equal(fit.text, transcript);
  assert.equal(fit.droppedChars, 0);
});

test("an unknown window does not trim: guessing a cap would lose data silently", () => {
  const transcript = "x".repeat(10_000_000);
  const fit = fitTranscript({ transcript, contextWindow: null, systemTokens: 100, outputTokens: 1_000 });
  assert.equal(fit.trimmed, false);
  assert.equal(fit.text, transcript);
});

test("an oversized transcript keeps the NEWEST text, on a line boundary", () => {
  const lines = Array.from({ length: 5_000 }, (_, i) => `line ${i}: ${"y".repeat(40)}`);
  const transcript = lines.join("\n");
  const window = 2_000; // small window forces trimming
  const fit = fitTranscript({ transcript, contextWindow: window, systemTokens: 100, outputTokens: 500, marginTokens: 0 });
  assert.equal(fit.trimmed, true);
  assert.ok(fit.droppedChars > 0);
  // The tail survives — that is the conversation's most recent work.
  assert.ok(fit.text.endsWith(transcript.slice(-40)), "ends with the newest line");
  assert.ok(fit.text.includes("line 4999"), "the last line is present");
  assert.ok(!fit.text.includes("line 0:"), "the oldest line is gone");
  assert.match(fit.text, /^\[earlier conversation omitted: [\d,]+ characters\]\n/, "a marker says what happened");
  // The kept text starts at a line boundary, not mid-line.
  const firstKept = fit.text.split("\n")[1]!;
  assert.match(firstKept, /^line \d+: y+$/);
});

test("the fitted transcript fits inside the space the window actually leaves", () => {
  const transcript = Array.from({ length: 2_000 }, (_, i) => `line ${i} ${"z".repeat(60)}`).join("\n");
  const contextWindow = 4_000;
  const systemTokens = 200;
  const outputTokens = 800;
  const margin = 512;
  const fit = fitTranscript({ transcript, contextWindow, systemTokens, outputTokens, marginTokens: margin });
  assert.equal(fit.trimmed, true);
  const budget = contextWindow - systemTokens - outputTokens - margin;
  assert.ok(fit.tokens <= budget, `fitted ${fit.tokens} tokens must fit the ${budget} available`);
});

test("a bigger window keeps more of the same conversation", () => {
  const transcript = Array.from({ length: 2_000 }, (_, i) => `line ${i} ${"q".repeat(50)}`).join("\n");
  const small = fitTranscript({ transcript, contextWindow: 8_000, systemTokens: 100, outputTokens: 1_000, marginTokens: 0 });
  const large = fitTranscript({ transcript, contextWindow: 64_000, systemTokens: 100, outputTokens: 1_000, marginTokens: 0 });
  assert.equal(small.trimmed, true);
  assert.ok(large.droppedChars < small.droppedChars, "a bigger model loses less of the conversation");
});

test("a window smaller than the fixed overhead passes through with a flag instead of discarding the conversation", () => {
  const transcript = "user: keep me\nassistant: ok";
  // The overhead alone overflows the window, so trimming cannot make it fit — sending only a marker would be worse.
  const fit = fitTranscript({ transcript, contextWindow: 100, systemTokens: 400, outputTokens: 400, marginTokens: 0 });
  assert.equal(fit.tightWindow, true);
  assert.equal(fit.text, transcript, "the conversation is not thrown away for nothing");
});

test("a nearly-full window keeps real text, never just a marker", () => {
  const transcript = Array.from({ length: 100 }, (_, i) => `line ${i} of the conversation`).join("\n");
  // 620 tokens of window, 500 of system prompt and 100 of margin → 20 tokens (80 chars) for the transcript.
  const fit = fitTranscript({ transcript, contextWindow: 620, systemTokens: 500, outputTokens: 0, marginTokens: 100 });
  assert.equal(fit.trimmed, true);
  const kept = fit.text.replace(/^\[earlier conversation omitted: [\d,]+ characters\]\n/, "");
  assert.ok(kept.length > 0, "something beyond the marker is kept");
  assert.ok(kept.trimEnd().endsWith("conversation"), "the newest line survives");
  assert.ok(fit.tokens <= 20, `stays inside the 20 tokens available (got ${fit.tokens})`);
});

test("the summary reservation never claims more than half the window", () => {
  assert.equal(summaryOutputBudget({ outputCap: null, contextWindow: 8_000 }), SUMMARY_OUTPUT_FLOOR);
  assert.equal(summaryOutputBudget({ outputCap: null, contextWindow: 128_000 }), 16_000, "window / 8");
  // A provider cap still wins.
  assert.equal(summaryOutputBudget({ outputCap: 4_000, contextWindow: 128_000 }), 4_000);
  // No window known → the generic fallback.
  assert.equal(summaryOutputBudget({ outputCap: null, contextWindow: null }), FALLBACK_OUTPUT_TOKENS);
});
