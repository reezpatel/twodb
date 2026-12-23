import assert from "node:assert/strict";
import { test } from "node:test";
import { ChromeHostError, BROWSER_CALL_TIMEOUT_MS, chromeHostTemplate, parseSpaces, spaceForCaller, summarise } from "./chrome-host.js";
import { ActionRequiredError, type ConnectorHost, type ConnectorRuntime } from "./types.js";

type Call = { target: string; method: string; payload: any; opts?: { timeoutMs?: number } };

interface Fake {
  host: ConnectorHost;
  calls: Call[];
  statuses: Array<[string, string | null | undefined]>;
}

/** A host whose Dispatch answers come from `respond`. `others` are the other chrome-host instances in the workspace. */
function fake(respond: (c: Call) => unknown, others: Array<{ id: string; name: string; config: Record<string, string> }> = []): Fake {
  const calls: Call[] = [];
  const host = {
    workspaceId: "w",
    instanceId: "me",
    async bridge(target: string, method: string, payload: unknown, opts?: { timeoutMs?: number }) {
      const call = { target, method, payload, opts } as Call;
      calls.push(call);
      const out = respond(call);
      if (out instanceof Error) throw out;
      return out;
    },
    async listInstancesWithConfig() {
      return others.map((o) => ({ ...o, enabled: true }));
    },
  } as unknown as ConnectorHost;
  return { host, calls, statuses: [] };
}

function runtime(f: Fake, config: Record<string, string>, spaceIds?: string[]): ConnectorRuntime {
  return {
    config,
    host: f.host,
    getState: async () => null,
    setState: async () => undefined,
    emit: async () => undefined,
    log: () => undefined,
    setStatus: async (s: string, m?: string | null) => void f.statuses.push([s, m]),
    ...(spaceIds ? { caller: { agentId: "agent-1", spaceIds } } : {}),
  } as unknown as ConnectorRuntime;
}

const inst = (space: string, state: string, extra: Record<string, unknown> = {}) => ({ space, os: "linux", state, paired: state === "running", httpPort: 9310, ...extra });
const cfg = (spaces: string[], runner = "divine") => ({ runner, spaces: JSON.stringify(spaces) });
const proxyReply = (body: unknown, status = 200) => ({ status, headers: {}, bodyBase64: Buffer.from(JSON.stringify(body)).toString("base64") });

test("parseSpaces accepts a clean list and de-duplicates", () => {
  assert.deepEqual(parseSpaces('["a","b","a"]'), ["a", "b"]);
  assert.deepEqual(parseSpaces(""), []);
  assert.deepEqual(parseSpaces(undefined), []);
  assert.deepEqual(parseSpaces('[" a "]'), ["a"]);
});

test("parseSpaces rejects ids that could become paths on the runner, and bad shapes", () => {
  for (const bad of ['["../x"]', '["a/b"]', '[""]', '[".h"]', '["a b"]', '{"a":1}', "not json", `["${"x".repeat(65)}"]`]) {
    assert.throws(() => parseSpaces(bad), ChromeHostError, bad);
  }
  assert.throws(() => parseSpaces(JSON.stringify(Array.from({ length: 33 }, (_, i) => `s${i}`))), /at most 32/);
});

test("spaceForCaller: exactly one hosted Space is required", () => {
  assert.equal(spaceForCaller(["a"], ["a", "b"]), "a");
  assert.equal(spaceForCaller(["x", "b"], ["a", "b"]), "b", "Spaces the runner does not host are ignored");
  assert.equal(spaceForCaller(["b", "b"], ["a", "b"]), "b", "duplicates collapse");
  const status = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      return (e as ChromeHostError).status;
    }
    assert.fail("expected a throw");
  };
  assert.equal(status(() => spaceForCaller(undefined, ["a"])), 400, "no caller Space");
  assert.equal(status(() => spaceForCaller([], ["a"])), 400);
  assert.equal(status(() => spaceForCaller(["z"], ["a"])), 403, "a Space this runner does not host");
  assert.equal(status(() => spaceForCaller(["a", "b"], ["a", "b"])), 400, "ambiguous: several hosted Spaces");
});

test("summarise maps runner states to a connector status", () => {
  assert.equal(summarise([], []).status, "stopped");
  assert.equal(summarise(["a"], [inst("a", "running")]).status, "running");
  assert.equal(summarise(["a", "b"], [inst("a", "running"), inst("b", "starting", { httpPort: 0 })]).status, "ok");
  assert.match(summarise(["a", "b"], [inst("a", "running")]).message ?? "", /starting b/, "a Space the runner has not listed yet is still starting");
  assert.equal(summarise(["a"], [inst("a", "needs_pairing")]).status, "action_required");
  assert.equal(summarise(["a"], [inst("a", "pairing_mismatch")]).status, "action_required");
  const err = summarise(["a"], [inst("a", "error", { error: "boom" })]);
  assert.equal(err.status, "error");
  assert.match(err.message ?? "", /a: boom/);
  assert.equal(summarise(["a"], [inst("b", "error")]).status, "ok", "only this instance's Spaces count");
});

test("health check asks the runner to converge to exactly the chosen Spaces", async () => {
  const f = fake(() => ({ instances: [inst("a", "running"), inst("b", "running")] }));
  const res = await chromeHostTemplate.healthCheck(cfg(["a", "b"]), f.host);
  assert.equal((res as any).status, "running");
  assert.deepEqual(f.calls.map((c) => [c.target, c.method, c.payload]), [["dispatch", "browser.ensure", { runnerId: "divine", spaces: ["a", "b"] }]]);
});

test("health check reports pairing as action_required, which keeps the instance saved", async () => {
  const f = fake(() => ({ instances: [inst("a", "needs_pairing")] }));
  await assert.rejects(chromeHostTemplate.healthCheck(cfg(["a"]), f.host), ActionRequiredError);
});

test("health check rejects a Space already hosted by another chrome-host instance", async () => {
  const f = fake(() => assert.fail("must not reach Dispatch"), [{ id: "other", name: "Mac mini", config: cfg(["a", "z"], "luffy") }]);
  await assert.rejects(chromeHostTemplate.healthCheck(cfg(["a", "b"]), f.host), (e: any) => e.status === 409 && /a \(on "Mac mini"\)/.test(e.message));
  assert.equal(f.calls.length, 0);
});

test("health check ignores its own saved Spaces when checking for duplicates", async () => {
  const f = fake(() => ({ instances: [inst("a", "running")] }), [{ id: "me", name: "mine", config: cfg(["a"]) }]);
  assert.equal(((await chromeHostTemplate.healthCheck(cfg(["a"]), f.host)) as any).status, "running");
});

test("health check surfaces a runner without --browsers as 424", async () => {
  const f = fake(() => Object.assign(new Error("Runner “plain” was not started with --browsers"), { code: "browsers_unavailable" }));
  await assert.rejects(chromeHostTemplate.healthCheck(cfg(["a"], "plain"), f.host), (e: any) => e.status === 424);
});

test("health check surfaces an offline runner as 409", async () => {
  const f = fake(() => Object.assign(new Error("offline"), { code: "runner_offline" }));
  await assert.rejects(chromeHostTemplate.healthCheck(cfg(["a"]), f.host), (e: any) => e.status === 409 && /offline/.test(e.message));
});

test("health check without a runner or with bad spaces fails before any call", async () => {
  const f = fake(() => assert.fail("no call expected"));
  await assert.rejects(chromeHostTemplate.healthCheck({ runner: "", spaces: "[]" }, f.host), /select a runner/);
  await assert.rejects(chromeHostTemplate.healthCheck({ runner: "divine", spaces: '["../x"]' }, f.host), /not a valid Space id/);
});

test("deleting an instance converges the runner to no Spaces", async () => {
  const f = fake(() => ({ instances: [] }));
  await chromeHostTemplate.onDelete!(cfg(["a", "b"]), f.host);
  assert.deepEqual(f.calls[0]!.payload, { runnerId: "divine", spaces: [] });
});

test("typed browser tools: discover MCP schemas and add status/restart", async () => {
  const f = fake((c) => {
    if (c.method === "browser.status") return { instances: [inst("a", "running", { httpPort: 9320 })] };
    if (c.method === "proxy.http")
      return proxyReply({
        tools: [
          { name: "browser_goto", description: "Open a URL", inputSchema: { type: "object", properties: { url: { type: "string", description: "URL" } }, required: ["url"] } },
          { name: "browser_snapshot", inputSchema: { type: "object", properties: { depth: { type: "number", description: "Depth" }, i: { type: "boolean", description: "Interactive" } } } },
        ],
      });
    return assert.fail(c.method);
  });
  const commands = await chromeHostTemplate.resolveCommands!(cfg(["a"]), f.host);
  assert.deepEqual(commands.map((c) => c.name), ["status", "restart", "browser_goto", "browser_snapshot"]);
  assert.equal(commands.some((c) => c.name === "browser"), false);
  assert.deepEqual(commands.find((c) => c.name === "browser_goto")?.params.url, { type: "string", description: "URL", required: true });
  assert.equal(commands.find((c) => c.name === "browser_snapshot")?.params.depth?.type, "number");
  assert.equal(commands.find((c) => c.name === "browser_snapshot")?.params.i?.type, "boolean");
  const proxy = f.calls.find((c) => c.method === "proxy.http")!;
  assert.equal(proxy.payload.path, "/mcp/tools");
  assert.equal(proxy.payload.method, "GET");
});

test("typed browser tools: starting browsers retain control tools until discovery is ready", async () => {
  const f = fake(() => ({ instances: [inst("a", "starting")] }));
  const commands = await chromeHostTemplate.resolveCommands!(cfg(["a"]), f.host);
  assert.deepEqual(commands.map((c) => c.name), ["status", "restart"]);
  (f.host as any).cachedCommands = () => [{ name: "browser_snapshot", description: "cached", params: {} }];
  const cached = await chromeHostTemplate.resolveCommands!(cfg(["a"]), f.host);
  assert.deepEqual(cached.map((c) => c.name), ["browser_snapshot"]);
});

test("typed browser call: routes name and arguments to the caller's Space with a finite timeout", async () => {
  const f = fake((c) => {
    if (c.method === "browser.status") return { instances: [inst("b", "running", { httpPort: 9320 })] };
    if (c.method === "proxy.http") return proxyReply({ ok: true, text: "✓ goto https://example.com" });
    return assert.fail(c.method);
  });
  const out = (await chromeHostTemplate.execute("browser_goto", { url: "https://example.com" }, runtime(f, cfg(["a", "b"]), ["b"]))) as { text: string };
  assert.equal(out.text, "✓ goto https://example.com");
  assert.deepEqual(f.calls.find((c) => c.method === "browser.status")!.payload, { runnerId: "divine", space: "b" });
  const proxy = f.calls.find((c) => c.method === "proxy.http")!;
  assert.equal(proxy.payload.port, 9320, "the port of the CALLER's Space, never another's");
  assert.equal(proxy.payload.path, "/mcp/call");
  assert.equal(proxy.payload.timeoutMs, BROWSER_CALL_TIMEOUT_MS);
  assert.deepEqual(JSON.parse(Buffer.from(proxy.payload.bodyBase64, "base64").toString()), { name: "browser_goto", arguments: { url: "https://example.com" } });
  assert.ok((proxy.opts?.timeoutMs ?? 0) > BROWSER_CALL_TIMEOUT_MS);
});

test("typed browser call: caller Space restrictions still apply", async () => {
  const f = fake(() => assert.fail("must not reach Dispatch"));
  await assert.rejects(chromeHostTemplate.execute("browser_snapshot", {}, runtime(f, cfg(["a"]), ["other"])), (e: any) => e.status === 403);
  await assert.rejects(chromeHostTemplate.execute("browser_snapshot", {}, runtime(f, cfg(["a"]))), (e: any) => e.status === 400);
  await assert.rejects(chromeHostTemplate.execute("browser_snapshot", {}, runtime(f, cfg(["a", "b"]), ["a", "b"])), (e: any) => e.status === 400);
  assert.equal(f.calls.length, 0);
});

test("typed browser call: not running, unpaired and runner errors are surfaced", async () => {
  const notReady = (state: string) => fake((c) => (c.method === "browser.status" ? { instances: [inst("a", state, { error: "why" })] } : assert.fail("must not proxy")));
  await assert.rejects(chromeHostTemplate.execute("browser_snapshot", {}, runtime(notReady("needs_pairing"), cfg(["a"]), ["a"])), ActionRequiredError);
  await assert.rejects(chromeHostTemplate.execute("browser_snapshot", {}, runtime(notReady("pairing_mismatch"), cfg(["a"]), ["a"])), ActionRequiredError);
  await assert.rejects(chromeHostTemplate.execute("browser_snapshot", {}, runtime(notReady("starting"), cfg(["a"]), ["a"])), (e: any) => e.status === 409);
  await assert.rejects(chromeHostTemplate.execute("browser_snapshot", {}, runtime(notReady("error"), cfg(["a"]), ["a"])), /error: why/);
  const failure = fake((c) => (c.method === "browser.status" ? { instances: [inst("a", "running", { httpPort: 9320 })] } : proxyReply({ ok: false, error: "Nothing matches #x" })));
  await assert.rejects(chromeHostTemplate.execute("browser_click", { target: "#x" }, runtime(failure, cfg(["a"]), ["a"])), (e: any) => e.status === 400 && /Nothing matches/.test(e.message));
});

test("generic browser command is removed", async () => {
  const f = fake(() => assert.fail("must not reach Dispatch"));
  await assert.rejects(chromeHostTemplate.execute("browser", { commands: "goto https://example.com" }, runtime(f, cfg(["a"]), ["a"])), (e: any) => e.status === 404);
  assert.equal(chromeHostTemplate.commands.some((c) => c.name === "browser"), false);
});

test("status is read-only (browser.list, never browser.ensure) and hides runner ports", async () => {
  const f = fake((c) => (c.method === "browser.list" ? { instances: [inst("a", "running"), inst("not-mine", "running")] } : assert.fail(c.method)));
  const out = (await chromeHostTemplate.execute("status", {}, runtime(f, cfg(["a"])))) as { instances: any[] };
  assert.deepEqual(f.calls.map((c) => c.method), ["browser.list"]);
  assert.equal(out.instances.length, 1, "other Spaces on the same runner are not this instance's business");
  assert.equal(out.instances[0].httpPort, undefined);
  assert.equal(out.instances[0].vncPort, undefined);
  assert.equal(out.instances[0].viewer, "novnc");
  assert.deepEqual(f.statuses[0], ["running", null]);
});

test("restart stops the caller's Space browser then re-converges", async () => {
  const f = fake(() => ({ instances: [inst("a", "running")] }));
  await chromeHostTemplate.execute("restart", {}, runtime(f, cfg(["a", "b"]), ["a"]));
  assert.deepEqual(f.calls.map((c) => [c.method, c.payload.space, c.payload.spaces]), [["browser.stop", "a", undefined], ["browser.ensure", undefined, ["a", "b"]]]);
});

test("unknown commands are rejected", async () => {
  const f = fake(() => ({ instances: [inst("a", "running")] }));
  await assert.rejects(chromeHostTemplate.execute("nope", {}, runtime(f, cfg(["a"]), ["a"])), (e: any) => e.status === 404);
});

test("the runner picker marks runners that were not started with --browsers", async () => {
  const host = {
    bridge: async () => [
      { name: "divine", status: "online", meta: { capabilities: ["browsers"] } },
      { name: "plain", status: "online", meta: { capabilities: [] } },
      { name: "gone", status: "offline", meta: { capabilities: ["browsers"] } },
    ],
  } as unknown as ConnectorHost;
  assert.deepEqual(await chromeHostTemplate.fieldOptions!("runner", host), [
    { value: "divine", label: "divine" },
    { value: "plain", label: "plain (no --browsers)" },
  ]);
  assert.deepEqual(await chromeHostTemplate.fieldOptions!("spaces", host), []);
});

test("template shape: a multiselect fed by Spaces, and a required runner", () => {
  const spaces = chromeHostTemplate.fields.find((f) => f.key === "spaces")!;
  assert.equal(spaces.type, "multiselect");
  assert.equal(spaces.source, "spaces");
  assert.equal(chromeHostTemplate.fields.find((f) => f.key === "runner")!.type, "select");
  assert.ok(chromeHostTemplate.commands.some((c) => c.name === "status"));
  assert.equal(chromeHostTemplate.commands.some((c) => c.name === "browser"), false);
  assert.equal(typeof chromeHostTemplate.resolveCommands, "function");
});

