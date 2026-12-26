import assert from "node:assert/strict";
import { test } from "node:test";
import { codeOf } from "../lib/host.ts";
import { eventReader, stream } from "./stream.ts";

test("messages are cut apart wherever the pieces end", () => {
  const text = 'data: {"a":1}\n\n:\n\ndata: {"b":"ä"}\n\ndata: {"c":3}\n\n';
  for (let size = 1; size < text.length; size++) {
    const got: string[] = [];
    const read = eventReader((m) => got.push(m));
    for (let i = 0; i < text.length; i += size) read(text.slice(i, i + size));
    assert.deepEqual(got, ['{"a":1}', '{"b":"ä"}', '{"c":3}']);
  }
});

const answer = (text: string, type = "text/event-stream", open = false) => {
  globalThis.fetch = (async (_: unknown, o: RequestInit) =>
    new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode(text));
          o.signal?.addEventListener("abort", () => c.error(new Error("aborted")));
          if (!open) c.close();
        },
      }),
      { headers: { "content-type": type } },
    )) as typeof fetch;
};
const piece = (p: unknown) => `data: ${JSON.stringify({ jsonrpc: "2.0", method: "kernel.piece", params: { id: 1, piece: p } })}\n\n`;
const run = async (stop = new AbortController()) => {
  const got: unknown[] = [];
  const end = await stream("x", {}, { workspace: "w", spaces: [] }, (p) => (got.push(p), p === "stop" && stop.abort()), stop.signal).then(() => "over", codeOf);
  return [got, end];
};
test("pieces, then how it ended", async () => {
  answer(piece("Still") + piece({ a: 1 }) + `data: {"jsonrpc":"2.0","id":1,"result":null}\n\n`);
  assert.deepEqual(await run(), [["Still", { a: 1 }], "over"]);
  answer(piece(1) + `data: {"id":1,"error":{"code":-32000,"message":"Bye","data":{"code":"server.stopping"}}}\n\n`);
  assert.deepEqual(await run(), [[1], "server.stopping"]);
});
test("an end without a reply is a lost connection, and stopping is not", async () => {
  answer(piece(1));
  assert.deepEqual(await run(), [[1], "offline"]);
  answer(piece("stop"), undefined, true);
  assert.deepEqual(await run(), [["stop"], "cancelled"]);
  answer(`{"id":null,"error":{"code":-32000,"message":"Sign in","data":{"code":"session.ended"}}}`, "application/json");
  assert.deepEqual(await run(), [[], "session.ended"]);
  answer("<h1>Bad gateway</h1>", "text/html");
  assert.deepEqual(await run(), [[], "offline"]);
});
test("a page that was left lets go of its connection", async () => {
  const page = new EventTarget();
  Object.assign(globalThis, { addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page) });
  answer(piece(1), undefined, true);
  const running = run();
  setTimeout(() => page.dispatchEvent(new Event("pagehide")), 20);
  assert.deepEqual(await running, [[1], "offline"]);
});
