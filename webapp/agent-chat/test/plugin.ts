// Run by crates/twodb-agent/tests/window.rs: what is behind the window, with a real server and a plugin that has a chat.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Log, openQuestion, answersOf, choose, NOTHING, pluginChat, type PluginChat, type Row } from "../src/lib/index.ts";

const [types, url, key, id] = process.argv.slice(2) as [string, string, string, string];
const { Client } = await import(types);
const c = new Client({ url, key });
const calls = {
  call: (m: string, p: object) => c.call(m, p),
  stream: async (m: string, p: object, tell: (piece: never) => void, stop: AbortSignal) => {
    const all = c.stream(m, p);
    stop.addEventListener("abort", () => void all.return());
    for await (const piece of all) {
      if (stop.aborted) return;
      tell(piece as never);
    }
  },
  openPage() {},
};
await c.call("money.chat.create", { id });
const host = pluginChat("money", id, calls);
const log = new Log(host);
let live = "";
const off = log.watch(() => {
  for (const r of log.now().rows) if (r.type === "text" && r.live) live = r.text;
});
const until = async (what: string, good: (rows: readonly Row[]) => unknown) => {
  for (let i = 0; i < 400; i++) {
    if (good(log.now().rows)) return;
    await new Promise((ok) => setTimeout(ok, 25));
  }
  throw new Error(`${what} does not happen: ${JSON.stringify(log.now(), null, 1)}`);
};
const ends = (n: number) => (rows: readonly Row[]) => rows.filter((r) => r.type === "end").length === n;

await host.prompt(randomUUID(), [{ type: "text", text: "buy bread\nask Really?" }]);
await until("the question", openQuestion);
const card = openQuestion(log.now().rows)!.card;
const field = card.fields[0]!;
await host.answer(card.question, answersOf(card, { [field.id]: choose(field, NOTHING, "yes") }));
await until("the end", ends(1));
await host.prompt(randomUUID(), [{ type: "text", text: "slow word" }]);
await until("the live text", () => live.includes("word3"));
await host.prompt(randomUUID(), [{ type: "text", text: "say now" }]);
await host.sendNow();
await until("the second end", ends(3));
const rows = log.now().rows;
assert.deepEqual(rows.map((r) => (r.type === "tool" ? `tool ${r.call.title} ${r.call.state}` : r.type === "text" ? `text ${r.text}` : r.type === "end" ? `end ${r.status}` : r.type)), [
  "user", "text I buy it.", "tool Spend done", "question", "text ok: Question: Really?\nAnswer: yes", "end done", "user", "end stopped", "user", "text now", "end done",
]);
assert.equal(rows.some((r) => r.type === "text" && r.live), false);
// Another window that is opened now shows the same.
const other = new Log(host);
const end = other.watch(() => {});
await new Promise((ok) => setTimeout(ok, 500));
assert.deepEqual(other.now().rows, rows);
assert.deepEqual((await host.find!("bre")).files.map((f) => f.path), ["bread"]);
assert.equal((await host.commands())[0]!.name, "month");
const all = (await c.call("money.chat.list", {})) as PluginChat[];
assert.equal(all[0]!.status, "done");
await c.call("money.chat.delete", { id });
await new Promise((ok) => setTimeout(ok, 500));
assert.equal(log.now().deleted, true);
off();
end();
console.log("all fine");
process.exit(0);
