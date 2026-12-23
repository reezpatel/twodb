import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveSpace, scopeOf, type Scope } from "./scope.js";
import type { PluginInvocation } from "@twodb/plugin-protocol";

const selected = (ids: string[]): Scope => ({ workspaceId: "w1", allSpaces: false, spaceIds: ids, actor: "user:u1", userId: "u1" });

test("an explicit directory Space is not replaced by the console's selected Space", () => {
  assert.equal(resolveSpace(selected(["default"]), "research"), "research");
  assert.equal(resolveSpace(selected(["default"])), "default");
  assert.equal(resolveSpace({ ...selected([]), allSpaces: true }, "research"), "research");
  assert.equal(resolveSpace({ ...selected([]), allSpaces: true }), "default");
  assert.equal(resolveSpace(selected(["default"]), "workspace-2/other-space"), "workspace-2/other-space");
  assert.equal(resolveSpace(selected(["default"]), ""), "default");
  assert.equal(resolveSpace(selected(["default"]), 42), "default");
});

test("scope still carries the verified console Space filter", () => {
  const scope = scopeOf({
    actor: { kind: "user", userId: "u1", workspaceId: "w1", spaceFilter: { kind: "selected", ids: ["default"] } },
  } as unknown as PluginInvocation);
  assert.deepEqual(scope.spaceIds, ["default"]);
  assert.equal(scope.allSpaces, false);
});
