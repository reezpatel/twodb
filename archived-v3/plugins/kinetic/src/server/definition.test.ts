import assert from "node:assert/strict";
import { test } from "node:test";
import { cronMatches, resolveMapping, topologicalNodes, validateDefinition, validateJson } from "./definition.js";
import type { WorkflowDefinition } from "./domain.js";

const base = (): WorkflowDefinition => ({
  nodes: [
    { id: "t", key: "trigger", name: "Trigger", type: "trigger", position: { x: 0, y: 0 }, config: { kind: "manual" } },
    { id: "s", key: "script", name: "Script", type: "script", position: { x: 1, y: 0 }, config: { code: "return input" } },
  ],
  edges: [{ id: "e", source: "t", target: "s" }],
});

test("validates DAG and required node config", () => {
  assert.deepEqual(validateDefinition(base()), []);
  const cycle = base();
  cycle.edges.push({ id: "back", source: "s", target: "t" });
  assert.ok(validateDefinition(cycle).some((e) => e.includes("cycle")));
  const disconnected = base();
  disconnected.edges = [];
  assert.ok(validateDefinition(disconnected).some((e) => e.includes("incoming")));
});

test("resolves exact JSON references and interpolated strings", () => {
  const context = {
    trigger: { payload: { id: 42, name: "Ada" } },
    input: { ok: true },
    nodes: { fetch: { output: { items: [1, 2] } } },
    execution: { id: "e" },
  };
  assert.deepEqual(
    resolveMapping({ id: "{{ $trigger.payload.id }}", text: "Hello {{ $trigger.payload.name }}", items: "{{ $nodes.fetch.output.items }}" }, context),
    { id: 42, text: "Hello Ada", items: [1, 2] },
  );
  assert.throws(() => resolveMapping("{{ $trigger.__proto__ }}", context), /Unsafe/);
  assert.throws(() => resolveMapping("{{ $unknown.id }}", context), /Unknown mapping root/);
  assert.equal(resolveMapping("User ${fetch.items}", context), "User [1,2]");
  assert.equal(resolveMapping("Hello ${fetch.items.0}", context), "Hello 1");
});

test("validates structured output", () => {
  const schema = { type: "object", required: ["id"], properties: { id: { type: "string" }, count: { type: "integer" } } };
  assert.deepEqual(validateJson({ id: "x", count: 2 }, schema), []);
  assert.equal(validateJson({ count: 1.5 }, schema).length, 2);
});

test("topological order puts dependencies first", () => {
  assert.deepEqual(
    topologicalNodes(base()).map((n) => n.id),
    ["t", "s"],
  );
});

test("cron matches five-field expressions with timezones", () => {
  const utc = (iso: string) => new Date(iso);
  assert.equal(cronMatches("*/5 * * * *", utc("2024-01-01T00:00:00Z"), "UTC"), true);
  assert.equal(cronMatches("*/5 * * * *", utc("2024-01-01T00:02:00Z"), "UTC"), false);
  assert.equal(cronMatches("0 9 * * Mon", utc("2024-01-01T09:00:00Z"), "UTC"), true);
  assert.equal(cronMatches("0 9 * * Mon", utc("2024-01-01T09:00:00Z"), "Asia/Tokyo"), false);
  assert.equal(cronMatches("0 0 1 * *", utc("2024-01-01T00:00:00Z"), "UTC"), true);
  assert.equal(cronMatches("0-30/15 * * * *", utc("2024-01-01T00:15:00Z"), "UTC"), true);
  assert.equal(cronMatches("* * * *", utc("2024-01-01T00:00:00Z"), "UTC"), false);
  assert.equal(cronMatches("0 9 * * 1", utc("2024-01-01T09:00:00Z"), "UTC"), true);
  assert.equal(cronMatches("0 9 * * Sun", utc("2024-01-07T09:00:00Z"), "UTC"), true);
  assert.equal(cronMatches("0 9 * * 7", utc("2024-01-07T09:00:00Z"), "UTC"), true);
  assert.equal(cronMatches("0 9 * * Fri-Mon", utc("2024-01-01T09:00:00Z"), "UTC"), true);
  assert.equal(cronMatches("30 8 * * Mon-Fri", utc("2024-01-01T08:30:00Z"), "America/New_York"), false);
  assert.equal(cronMatches("30 8 * * Mon-Fri", utc("2024-01-01T13:30:00Z"), "America/New_York"), true);
});
