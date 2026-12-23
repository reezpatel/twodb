import assert from "node:assert/strict";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { completeStream } from "./completions.js";
import { startOAuth, pollOAuth, completeOAuth } from "./oauth.js";
import type { LiveConnection } from "./types.js";

const serve = (handler: http.RequestListener) =>
  new Promise<{ url: string; close(): void }>((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, close: () => server.close() }));
  });
const connection = (baseUrl: string): LiveConnection => ({
  id: "c",
  workspace_id: "w",
  space_id: "",
  name: "n",
  provider: "openai-compatible",
  base_url: baseUrl,
  api_key: "k",
  default_model: null,
  config: null,
  created_at: "",
  configParsed: {},
});
const request = { model: "m", messages: [{ role: "user" as const, content: "hi" }], stream: true };

test("SSE: CRLF framing and events split across chunk boundaries still yield usage and tool names", async () => {
  const body = `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ function: { name: "lookup" } }] } }] })}\r\n\r\ndata: ${JSON.stringify({ usage: { prompt_tokens: 4, completion_tokens: 9 } })}\r\n\r\ndata: [DONE]\r\n\r\n`;
  const server = await serve((_req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    // split mid-event, mid-CRLF
    res.write(body.slice(0, 37));
    setTimeout(() => res.end(body.slice(37)), 10);
  });
  try {
    const out: string[] = [];
    const result = await completeStream(connection(server.url), request, (t) => out.push(t));
    assert.equal(result.ok, true);
    assert.deepEqual(result.usage, { inputTokens: 4, outputTokens: 9, toolNames: ["lookup"] });
    assert.equal(out.filter((t) => t.includes("[DONE]")).length, 1);
    assert.ok(out.every((t) => t.startsWith("data: ") && t.endsWith("\n\n")));
  } finally {
    server.close();
  }
});

test("provider errors on a streaming request come back as a body, not silently dropped", async () => {
  const server = await serve((_req, res) => void res.writeHead(401, { "content-type": "application/json" }).end('{"error":"bad key"}'));
  try {
    const out: string[] = [];
    const result = await completeStream(connection(server.url), request, (t) => out.push(t));
    assert.equal(result.ok, false);
    assert.equal(result.status, 401);
    assert.equal((result as { body?: string }).body, '{"error":"bad key"}');
    assert.deepEqual(out, []);
  } finally {
    server.close();
  }
});

test("OAuth: authorize URL carries a PKCE S256 challenge and a per-flow state; flows are provider-bound", async () => {
  const { url, state } = await startOAuth("codex");
  const params = new URL(url).searchParams;
  assert.equal(params.get("code_challenge_method"), "S256");
  assert.match(params.get("code_challenge") ?? "", /^[A-Za-z0-9_-]{43}$/);
  assert.equal(params.get("state"), state);
  assert.equal(params.get("originator"), "two-router");
  assert.equal(params.get("redirect_uri"), "http://localhost:1455/auth/callback");
  assert.deepEqual(pollOAuth("codex", state), { status: "pending" });
  assert.deepEqual(pollOAuth("claude-code", state), { status: "unknown" });
  assert.deepEqual(await completeOAuth("claude-code", `code ${state}`), { status: "unknown" });
  assert.deepEqual(await completeOAuth("codex", "garbage"), { status: "invalid_input" });
});
