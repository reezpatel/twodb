import assert from "node:assert/strict";
import { test } from "node:test";
import { guest, readLink } from "./ask.ts";

const link = { workspace: "01MAJF00000000000000000000", secret: "a".repeat(64) };

test("a link", () => {
  assert.deepEqual(readLink(`#${link.workspace}.${link.secret}`), link);
  for (const wrong of ["", "#", `#${link.secret}`, `#${link.workspace}.${link.secret}/x`, `#../../rpc.${link.secret}`]) assert.equal(readLink(wrong), undefined);
});
test("the secret is only in a header, and what is the same is not read again", async () => {
  const asked: [string, Record<string, string>][] = [];
  const replies = [new Response(JSON.stringify({ name: "Shop" }), { headers: { "x-layers-seen": "1" } }), new Response(null, { status: 204 }), new Response("", { status: 404 })];
  const g = guest(link, async (at, o) => (asked.push([String(at), o!.headers as Record<string, string>]), replies.shift()!));
  const first = await g.board();
  assert.equal(await g.board(), first);
  await assert.rejects(g.board(), { code: "gone" });
  assert.ok(asked.every(([at, h]) => !at.includes(link.secret) && h["x-layers-link"] === link.secret));
  assert.deepEqual(asked.map(([, h]) => h["x-layers-seen"]), [undefined, "1", "1"]);
});

