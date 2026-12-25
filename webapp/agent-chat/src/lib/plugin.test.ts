import assert from "node:assert/strict";
import test from "node:test";
import type { OpenPiece } from "../api/worker.ts";
import { Log } from "./log.ts";
import { chatInfo, pluginChat, type PluginCalls } from "./plugin.ts";

test("a chat of a plugin", async () => {
  const asked: [string, object][] = [];
  let deleted = false;
  const calls: PluginCalls = {
    call: async (m, p) => void asked.push([m, p]),
    stream: async (m, p, tell, stop) => {
      asked.push([m, p]);
      if (deleted) throw Object.assign(new Error("This chat does not exist."), { code: "chat.missing" });
      const say = tell as (p: OpenPiece) => void;
      say({ kind: "log", first: 1, entries: [{ n: 1, at: 1, item: { type: "text", of: "text2", text: "Hello" } }] });
      say({ kind: "ready" });
      await new Promise((ok) => stop.addEventListener("abort", ok));
    },
    openPage() {},
  };
  const host = pluginChat("money", "c1", calls);
  const log = new Log(host);
  const off = log.watch(() => {});
  await new Promise((ok) => setTimeout(ok, 50));
  assert.equal(log.now().rows.length, 1);
  assert.equal(asked[0]![0], "money.chat.open");
  await host.prompt("m1", [{ type: "text", text: "Hi" }]);
  await host.answer("q", []);
  await host.changeQueue("m1", []);
  assert.deepEqual(asked.slice(1), [
    ["money.chat.prompt", { id: "c1", message: "m1", parts: [{ type: "text", text: "Hi" }] }],
    ["money.chat.answer", { id: "c1", question: "q", answers: [] }],
    ["money.chat.change_queue", { id: "c1", message: "m1", parts: [] }],
  ]);
  off();
  deleted = true;
  const other = new Log(host);
  const end = other.watch(() => {});
  await new Promise((ok) => setTimeout(ok, 50));
  assert.equal(other.now().deleted, true);
  end();
});
test("what the window needs besides", () => {
  const c = { id: "c", title: "", status: "new" as const, about: null, created: 1, used: 1, last: 0, seen: 0, queue: [], context: null };
  assert.deepEqual([chatInfo(c).until, chatInfo(c).options], [null, []]);
});
