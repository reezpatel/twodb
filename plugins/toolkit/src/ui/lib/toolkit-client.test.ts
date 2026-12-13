import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { createToolkitClient } from "./toolkit-client.js";

const context = (spaceIds: string[]) =>
  ({ pluginId: "toolkit", workspaceId: "workspace 1", userId: "u1", spaceIds, call: async () => ({}), navigate: () => {} }) as unknown as ConsolePluginContext;

test("listSpaces lists every workspace Space, not just the console view filter", async (t) => {
  const originalFetch = globalThis.fetch;
  let requested = "";
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    requested = String(input);
    return new Response(JSON.stringify({ spaces: [{ id: "default", name: "Default" }, { id: "research", name: "Research" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  // The shell shows all Spaces → the view filter is empty; the picker must still be populated.
  const client = createToolkitClient(context([]));
  assert.deepEqual(await client.listSpaces(), {
    spaces: [
      { id: "default", name: "Default" },
      { id: "research", name: "Research" },
    ],
  });
  assert.equal(requested, "/api/spaces?workspaceId=workspace%201");
});

test("listSpaces falls back to the view filter only when the console list is unavailable", async (t) => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response("nope", { status: 503 })) as typeof fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const client = createToolkitClient(context(["default"]));
  assert.deepEqual(await client.listSpaces(), { spaces: [{ id: "default", name: "default" }] });
});

