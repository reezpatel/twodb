import { finishGoogle, googleReturn, nativeGoogleCallback } from "./connected.ts";
import { test } from "node:test";
import assert from "node:assert/strict";

test("the native callback is explicit and the return has only a valid account id", () => {
  const id = "01MAJME0000000000000000000";
  assert(nativeGoogleCallback("?app=1&state=opaque&code=secret"));
  assert(!nativeGoogleCallback("?state=opaque"));
  assert.equal(googleReturn(id), `twodb-engage://gmail-connected?account=${id}`);
  assert.equal(googleReturn("javascript:alert(1)"), undefined);
});

test("the callback tries workspaces in order but never hides a real OAuth failure", async () => {
  const id = "01MAJME0000000000000000000";
  const asked: string[] = [];
  const done = await finishGoogle(["wrong", "right", "unused"], "state", "code", async (_m, _p, scope) => {
    asked.push(scope.workspace);
    if (scope.workspace !== "right") throw Object.assign(new Error("Try another."), { code: "engage.sign_in_expired" });
    return { id };
  });
  assert.equal(done.id, id);
  assert.deepEqual(asked, ["wrong", "right"]);
  await assert.rejects(finishGoogle(["wrong"], "state", "code", async () => { throw new Error("No network."); }), /No network/);
});

