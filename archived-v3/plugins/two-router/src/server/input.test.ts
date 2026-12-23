import assert from "node:assert/strict";
import { test } from "node:test";
import { Either, Schema } from "effect";
import { CompletionInput } from "./domain.js";
import { toCompletionRequest } from "./handlers.js";
import { anthropicMessages } from "./providers/wires.js";

const round = {
  model: "connection/model",
  stream: true,
  messages: [
    { role: "system", content: "Use tools." },
    { role: "user", content: "Run a command" },
    {
      role: "assistant",
      content: null,
      tool_calls: [{ id: "call-1", type: "function", function: { name: "execute", arguments: '{"command":"pwd"}' } }],
    },
    { role: "tool", tool_call_id: "call-1", content: "/work" },
  ],
  tools: [{ type: "function", function: { name: "execute", description: "Run", parameters: { type: "object" } } }],
};

test("accepts the OpenAI tool-call history emitted by Decode after a tool round", () => {
  const decoded = Either.getOrThrow(Schema.decodeUnknownEither(CompletionInput)(round));
  assert.equal(decoded.messages[3].role, "tool");
  assert.equal(decoded.messages[3].tool_call_id, "call-1");
  assert.equal(decoded.messages[2].content, null);
  const forwarded = toCompletionRequest(decoded, "model");
  assert.equal(forwarded.messages[3].tool_call_id, "call-1");
  assert.equal(forwarded.messages[2].tool_calls?.[0]?.function?.name, "execute");
  assert.equal(forwarded.messages[3].content, "/work");
  // The same OpenAI history is translated into Anthropic tool_use/tool_result
  // blocks; this is the path used by all Claude-compatible connections.
  const translated = anthropicMessages(forwarded.messages as never) as { messages: any[] };
  assert.ok(JSON.stringify(translated).includes("tool_use"));
  assert.ok(JSON.stringify(translated).includes("tool_result"));
});

test("still rejects an empty conversation", () => {
  assert.equal(Either.isLeft(Schema.decodeUnknownEither(CompletionInput)({ model: "a/b", messages: [] })), true);
});
