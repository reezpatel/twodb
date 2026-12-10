import assert from "node:assert/strict";
import { test } from "node:test";
import { buildRequest, cleanSchema, geminiContents, SKIP_THOUGHT_SIGNATURE } from "./antigravity.js";
import { createGeminiTranslator } from "./gemini-stream.js";
import { quotaGroup, selectableModelIds } from "../lib/antigravity.js";

test("messages: system → systemInstruction, tool calls/results pair into model/user turns", () => {
  const { system, contents } = geminiContents(
    [
      { role: "system", content: "be brief" },
      { role: "user", content: "ls" },
      { role: "assistant", content: null, tool_calls: [{ id: "c1", function: { name: "bash", arguments: '{"cmd":"ls"}' } }] },
      { role: "tool", tool_call_id: "c1", content: "a.txt" },
    ],
    "gemini-3-pro",
  );
  assert.equal(system, "be brief");
  assert.deepEqual(contents.map((c) => c.role), ["user", "model", "user"]);
  const call = contents[1]!.parts[0] as any;
  assert.deepEqual(call.functionCall, { name: "bash", args: { cmd: "ls" }, id: "c1" });
  assert.equal(call.thoughtSignature, SKIP_THOUGHT_SIGNATURE);
  assert.deepEqual((contents[2]!.parts[0] as any).functionResponse, { name: "bash", id: "c1", response: { output: "a.txt" } });
});

test("request envelope + schema cleanup", () => {
  const body = buildRequest(
    { model: "gemini-3-pro", messages: [{ role: "user", content: "hi" }], tools: [{ type: "function", function: { name: "t", parameters: { type: "object", additionalProperties: false, properties: { title: { type: "string", default: "x" } } } } }] },
    "proj",
  ) as any;
  assert.equal(body.project, "proj");
  assert.equal(body.requestType, "agent");
  assert.deepEqual(body.request.tools[0].functionDeclarations[0].parameters, { type: "object", properties: { title: { type: "string" } } });
  assert.deepEqual(cleanSchema({ $schema: "x", a: 1 }), { a: 1 });
});

test("stream: text, thought, tool call and usage become OpenAI chunks", () => {
  const t = createGeminiTranslator("m");
  const evt = (parts: unknown[], extra: object = {}) => t.translate(JSON.stringify({ response: { candidates: [{ content: { parts }, ...extra }] } }));
  const out = [
    evt([{ text: "think", thought: true }]),
    evt([{ text: "hello" }]),
    evt([{ functionCall: { name: "bash", args: { cmd: "ls" } }, thoughtSignature: "sig" }], { finishReason: "STOP" }),
    t.translate(JSON.stringify({ response: { usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2, thoughtsTokenCount: 1 } } })),
    t.finalize(),
  ].join("");
  assert.match(out, /"reasoning_content":"think"/);
  assert.match(out, /"content":"hello"/);
  assert.match(out, /"name":"bash","arguments":"{\\"cmd\\":\\"ls\\"}"/);
  assert.match(out, /"finish_reason":"tool_calls"/);
  assert.match(out, /"prompt_tokens":5,"completion_tokens":3/);
});

test("models + quota grouping", () => {
  const data = { models: { "claude-sonnet-4-6": {}, "gemini-3-flash": {}, off: { disabled: true }, hidden: {} }, agentModelSorts: [{ groups: [{ modelIds: ["claude-sonnet-4-6", "gemini-3-flash", "off"] }] }] };
  assert.deepEqual(selectableModelIds(data), ["claude-sonnet-4-6", "gemini-3-flash"]);
  assert.equal(quotaGroup("gemini-3-flash"), "gemini-flash");
  assert.equal(quotaGroup("gemini-3-pro"), "gemini-pro");
  assert.equal(quotaGroup("claude-opus"), "claude");
});
