import { test } from "node:test";
import assert from "node:assert/strict";
import { blankDefinition, createKineticClient, listSpaces } from "./lib/kinetic-client";
import { promptSyntax, variablesFor } from "./lib/variables";

/** The UI client is a thin typed wrapper over `context.call` — verify the mapping and helpers. */
test("kinetic client maps every view call to a plugin RPC", async () => {
  const calls: Array<{ method: string; payload: unknown }> = [];
  const context = {
    pluginId: "kinetic",
    workspaceId: "w1",
    spaceIds: ["s1"],
    userId: "u1",
    call: async <T>(method: string, payload?: unknown): Promise<T> => {
      calls.push({ method, payload });
      return {} as T;
    },
    navigate: () => {},
  };
  const client = createKineticClient(context);
  await client.workflows();
  await client.create({ name: "x", spaceId: "s1", definition: blankDefinition() });
  await client.publish("wf1");
  await client.run("wf1", { a: 1 });
  await client.executions("wf1");
  await client.execution("ex1");
  await client.cancel("ex1");
  await client.retry("ex1");
  await client.metadata();
  await client.remove("wf1");
  assert.deepEqual(
    calls.map((c) => c.method),
    [
      "workflows.list",
      "workflows.create",
      "workflows.publish",
      "workflows.run",
      "executions.list",
      "executions.get",
      "executions.cancel",
      "executions.retry",
      "editor.metadata",
      "workflows.delete",
    ],
  );
  assert.deepEqual(calls[3]!.payload, { id: "wf1", input: { a: 1 } });
});

test("blank definition seeds one manual trigger", () => {
  const def = blankDefinition();
  assert.equal(def.nodes.length, 1);
  assert.equal(def.nodes[0]!.type, "trigger");
  assert.equal(def.nodes[0]!.config.kind, "manual");
  assert.deepEqual(def.edges, []);
});

test("variable picker lists upstream outputs and converts prompt syntax", () => {
  const definition = {
    nodes: [
      { id: "t", key: "trigger", name: "Trigger", type: "trigger", position: { x: 0, y: 0 }, config: { kind: "webhook" } },
      {
        id: "a",
        key: "fetch",
        name: "Fetch",
        type: "script",
        position: { x: 1, y: 0 },
        config: {},
        outputSchema: { type: "object", properties: { title: { type: "string", description: "The title" } } },
      },
      { id: "b", key: "later", name: "Later", type: "output", position: { x: 2, y: 0 }, config: {} },
    ],
    edges: [
      { id: "e1", source: "t", target: "a" },
      { id: "e2", source: "a", target: "b" },
    ],
  };
  const variables = variablesFor(definition as any, definition.nodes[2]! as any);
  assert.ok(variables.some((v) => v.path === "{{ $nodes.fetch.output.title }}"));
  assert.ok(variables.some((v) => v.label === "fetch.title" && v.description === "The title"));
  assert.equal(promptSyntax("{{ $nodes.fetch.output.title }}"), "${fetch.title}");
  assert.equal(promptSyntax("plain"), "plain");
});

test("listSpaces surfaces console errors as ApiError", async () => {
  const original = global.fetch;
  global.fetch = (async () => new Response("nope", { status: 500 })) as any;
  try {
    await assert.rejects(() => listSpaces("w1"), /Unable to load Spaces/);
  } finally {
    global.fetch = original;
  }
});
