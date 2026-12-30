import assert from "node:assert/strict";
import { test } from "node:test";
import { nativeHost } from "./host.ts";

type Asked = [string, unknown, { headers: Record<string, string> } | undefined];
const asked: Asked[] = [];
let answer: () => unknown = () => null;
Object.assign(globalThis, { window: { __TAURI_INTERNALS__: { invoke: async (...a: Asked) => (asked.push(a), answer()) } } });
const said: unknown[] = [];
const host = nativeHost<Record<string, { params: unknown; result: unknown }>, "mail">("home-1", ["one", "two"] as never, ["mail"], { onSaved: (name) => said.push(name), onProblem: (e) => said.push((e as { code: string }).code) });

test("a file has the kind that its bytes say, as nothing else knows it", async () => {
  answer = () => Uint8Array.from("%PDF-1.7", (c) => c.charCodeAt(0)).buffer;
  const file = await host.readFile("here:x");
  assert.deepEqual([file.type, file.size], ["application/pdf", 8]);
  assert.deepEqual(asked.pop()?.slice(0, 2), ["read_file", { home: "home-1", link: "here:x" }]);
});
test("a generated export is saved locally and its name comes back", async () => {
  answer = () => "inventory.csv";
  const result = await host.save?.("inventory.csv", new Blob(["Name\nCable\n"]));
  assert.equal(result, "inventory.csv");
  assert.deepEqual(asked.pop(), ["save_data", new Uint8Array([78, 97, 109, 101, 10, 67, 97, 98, 108, 101, 10]), { headers: { home: "home-1", name: "inventory.csv" } }]);
  assert.deepEqual(said, ["inventory.csv"]);
});
test("a call goes to the selected spaces, or to the one it is for", async () => {
  answer = () => 1;
  await host.call("a.b", { x: 1 });
  assert.deepEqual(asked.pop()?.[1], { home: "home-1", method: "a.b", params: { x: 1 }, spaces: ["one", "two"] });
  await host.call("a.b", {}, "two" as never);
  assert.deepEqual((asked.pop()?.[1] as { spaces: string[] }).spaces, ["two"]);
});
test("a file is sent as it is, and not after it was stopped", async () => {
  answer = () => null;
  const parts: number[] = [];
  const link = { url: "new:ü", headers: [] };
  await host.sendFile(link, new File(["abc"], "a.txt"), (n) => parts.push(n));
  const [command, body, options] = asked.pop()!;
  assert.deepEqual([command, [...(body as Uint8Array)], options?.headers, parts], ["write_file", [97, 98, 99], { home: "home-1", link: "new%3A%C3%BC" }, [1]]);
  await assert.rejects(host.sendFile(link, new File(["abc"], "a.txt"), () => {}, AbortSignal.abort()), { code: "cancelled" });
  assert.equal(asked.length, 0);
});
test("problems are told in the words of the screens", async () => {
  answer = () => Promise.reject({ code: "server.unreachable", message: "This needs the server." });
  await assert.rejects(host.call("a.b", {}), { code: "offline", message: "This needs the server." });
  host.openFile("here:x");
  await new Promise((ok) => setTimeout(ok, 0));
  assert.deepEqual(said, ["inventory.csv", "offline"]);
});
