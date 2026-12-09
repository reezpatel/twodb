import assert from "node:assert/strict";
import { test } from "node:test";
import { makeBridge } from "./host.js";

test("bridge failures identify the target operation and retain the typed error", async () => {
  const original = Object.assign(new Error("Stream not found or expired"), { code: "not_found" });
  const client = {
    bridge: () => {
      throw original;
    },
  } as never;
  const source = () => {
    throw new Error("unused");
  };
  await assert.rejects(
    () => makeBridge(client, source)("two-router", "completions.poll", { streamId: "not-logged" }),
    (error: Error & { code?: string }) => {
      assert.equal(error.code, "not_found");
      assert.equal(error.message, "two-router.completions.poll: Stream not found or expired");
      return true;
    },
  );
});

test("a terminal runner-disconnect event fails the streamed call immediately", async () => {
  const { createDispatchClient } = await import("./dispatch.js");
  const client = createDispatchClient(async (_target, method, payload) => {
    if (method === "calls.start") return { callId: "call-1" };
    if (method === "calls.events") return { events: [{ seq: 1, type: "done", error: "Runner disconnected", exitCode: null }] };
    throw new Error(String(method));
  });
  const chunks: any[] = [];
  await assert.rejects(async () => {
    for await (const chunk of client.call("runner", "pwd", "/work", 60_000)) chunks.push(chunk);
  }, /Runner disconnected/);
});
