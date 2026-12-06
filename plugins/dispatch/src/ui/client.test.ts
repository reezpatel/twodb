import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createDispatchClient } from "./lib/dispatch-client.js";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

const context = (call: (method: string, payload?: unknown) => Promise<unknown>): ConsolePluginContext => ({
  pluginId: "dispatch",
  workspaceId: "workspace",
  spaceIds: ["space"],
  userId: "user",
  call: call as ConsolePluginContext["call"],
  navigate: () => undefined,
});

describe("Dispatch browser client", () => {
  it("uses host RPC and follows monotonic log cursors until completion", async () => {
    const calls: { method: string; payload: any }[] = [];
    let page = 0;
    const client = createDispatchClient(
      context(async (method, payload) => {
        calls.push({ method, payload });
        if (method === "jobs.logs") return { lines: page === 0 ? [{ seq: 1, stream: "stdout", line: "one" }] : [{ seq: 2, stream: "stderr", line: "two" }] };
        if (method === "jobs.get") return { id: "job", status: ++page > 1 ? "completed" : "running", exitCode: 0 };
        throw new Error(`unexpected ${method}`);
      }),
    );
    const lines: string[] = [];
    let done = false;
    await new Promise<void>((resolve, reject) => {
      client.tailFollow(
        "job",
        (line) => lines.push(line.line),
        (status, exitCode) => {
          try {
            assert.equal(status, "completed");
            assert.equal(exitCode, 0);
            done = true;
            resolve();
          } catch (error) {
            reject(error);
          }
        },
        { intervalMs: 500, onError: reject },
      );
    });
    assert.equal(done, true);
    assert.deepEqual(lines, ["one", "two"]);
    assert.equal(calls.filter((call) => call.method === "jobs.logs")[1].payload.afterSeq, 1);
  });

  it("stops a pending follow without another request", async () => {
    let requests = 0;
    const client = createDispatchClient(
      context(async () => {
        requests++;
        await new Promise((resolve) => setTimeout(resolve, 20));
        return { lines: [] };
      }),
    );
    const stop = client.tailFollow(
      "job",
      () => undefined,
      () => undefined,
      { intervalMs: 500 },
    );
    stop();
    stop();
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(requests, 0);
  });
});
