import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { invocationSigningKey, signInvocationBody, verifyPluginInvocation } from "./invocation.js";

const key = invocationSigningKey("test-secret");
const body = {
  invocationId: "invocation",
  caller: { kind: "host", pluginId: null },
  targetPluginId: "dispatch",
  actor: { kind: "user", userId: "user", workspaceId: "workspace", spaceFilter: { kind: "all", ids: [] }, authzVersion: "v1" },
  delegationId: null,
  capabilities: [],
  deadline: new Date(Date.now() + 30_000).toISOString(),
  traceId: "trace",
};

describe("plugin WebSocket invocation verification", () => {
  it("accepts a host-signed invocation for the target plugin", () => {
    const invocation = { ...body, proof: signInvocationBody(body, key) };
    assert.equal(verifyPluginInvocation(invocation, key.toString("base64url"), "dispatch").actor.workspaceId, "workspace");
  });
  it("rejects tampering, wrong targets, and expired invocations", () => {
    const invocation = { ...body, proof: signInvocationBody(body, key) };
    assert.throws(() => verifyPluginInvocation({ ...invocation, actor: { ...body.actor, workspaceId: "other" } }, key.toString("base64url"), "dispatch"));
    assert.throws(() => verifyPluginInvocation(invocation, key.toString("base64url"), "other"));
    const expired = { ...body, deadline: new Date(Date.now() - 1000).toISOString() };
    assert.throws(() => verifyPluginInvocation({ ...expired, proof: signInvocationBody(expired, key) }, key.toString("base64url"), "dispatch"));
  });
});
