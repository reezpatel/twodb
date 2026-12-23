// Run by types.rs: uses the generated types against a real server.
import { Client, TwoDbError } from "./types/client.ts";
import type * as kernel from "./types/kernel.ts";
import type * as example from "./types/example.ts";

const [url, key] = process.argv.slice(2) as [string, string];
type All = kernel.Methods & example.Methods;
const c = new Client<All>({ url, key });
function same(a: unknown, b: unknown) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${JSON.stringify(a)} is not ${JSON.stringify(b)}`);
}
async function error(work: Promise<unknown>): Promise<unknown> {
  return work.then(() => undefined, (e: unknown) => e);
}

const spaces = await c.call("kernel.spaces", {});
same(spaces.map((s) => s.name), ["General"]);
// `tags` has a default, so it may be left out, and is always in the reply.
const item: example.Item = await c.in(spaces[0]!.id).call("example.create", { title: "Hi", kind: { type: "sized", size: 1.5 }, near: { name: "Home" }, trip: { to: { name: "Sea" } } });
const sea: { name: string; far: boolean } | undefined = item.trip?.to; // left out above, always there now
same(sea?.far, false);
const marks: (number | null)[] = item.marks;
same(marks, [1, null]);
same([item.title, item.tags, item.near?.far, item.spaces], ["Hi", [], false, [spaces[0]!.id]]);

const e = await error(c.in(spaces[0]!.id).call("example.create", { title: "x".repeat(30), kind: { type: "plain" } }));
if (!c.failed("example.create", e, "example.title_too_long")) throw e;
const most: number = e.data.most;
same([most, e.message], [20, "The title is too long."]);
const none = await error(c.call("example.create", { title: "Hi", kind: { type: "plain" } }));
same(none instanceof TwoDbError && none.code, "scope.space_required");

let sum = 0;
for await (const n of c.stream("example.count", { to: 4, every_ms: 0 })) sum += n;
same(sum, 10);
for await (const n of c.stream("example.count", { to: 1000000, every_ms: 10 })) if (n === 3) break;
await new Promise((ok) => setTimeout(ok, 500));
same(await c.call("example.stopped", {}), 1);
const failed = await error((async () => { for await (const _ of c.stream("example.count", { to: 13, every_ms: 0 })); })());
same(failed instanceof TwoDbError && failed.code, "example.title_too_long");
const wrong = new Client<All>({ url, key: "tdb_x" });
same(((await error(wrong.stream("example.count", { to: 1, every_ms: 0 }).next())) as TwoDbError).code, "key.invalid");
const big = await error(c.call("example.create", { title: "x".repeat(1_100_000), kind: { type: "plain" } }));
same((big as TwoDbError).code, "connection.lost");

// What must not compile. The type check fails if one of these is fine.
export async function never(id: kernel.Methods["kernel.members"]["result"][number]["user"]) {
  // @ts-expect-error: a field is missing
  await c.call("example.create", { title: "Hi" });
  // @ts-expect-error: no such method
  await c.call("example.hidden", {});
  // @ts-expect-error: this one streams
  await c.call("example.count", { to: 1, every_ms: 1 });
  // @ts-expect-error: a user is no space
  c.in(id);
  // @ts-expect-error: no such kind
  await c.call("example.create", { title: "Hi", kind: { type: "round" } });
  // @ts-expect-error: another method's error
  c.failed("example.create", e, "example.nothing");
}

// The network cuts the text anywhere.
const real = globalThis.fetch;
const pieces = [1, 2].map((n) => `data: {"method":"kernel.piece","params":{"piece":${n}}}\n\n`).join(": quiet\n\n") + 'data: {"id":1,"result":null}\n\n';
globalThis.fetch = async () => new Response(new ReadableStream({
  start(to) {
    for (const byte of new TextEncoder().encode(pieces)) to.enqueue(new Uint8Array([byte]));
    to.close();
  },
}), { headers: { "content-type": "text/event-stream" } });
const got: number[] = [];
for await (const n of c.stream("example.count", { to: 2, every_ms: 0 })) got.push(n);
same(got, [1, 2]);
globalThis.fetch = async () => new Response('{"id":1,"error":{"message":"Wait","data":{"code":"too_many_requests"}}}', { status: 429 });
same(((await error(c.stream("example.count", { to: 1, every_ms: 0 }).next())) as TwoDbError).code, "too_many_requests");
globalThis.fetch = real;
console.log("all fine");
