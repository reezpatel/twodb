import assert from "node:assert/strict";
import test from "node:test";
import { scopedHost } from "../scope.ts";

test("The hub overview uses every loaded space, never widening an explicit one", async () => {
  const scopes: unknown[] = [];
  const host = { call: async (_method: string, _params: unknown, space?: unknown) => { scopes.push(space); return []; } };
  const scoped = scopedHost(host as never, [{ id: "space-a", name: "A" }, { id: "space-b", name: "B" }] as never);
  await scoped.call("kernel.spaces", {});
  await scoped.call("publish.overview" as never, {} as never, "space-b" as never);
  assert.deepEqual(scopes, [["space-a", "space-b"], "space-b"]);
});
