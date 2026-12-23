import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";
import { artisanClient } from "./decode-client.js";
import { bindHost } from "./host.js";

test("listSpaces returns every workspace Space instead of the console view filter", async (t) => {
  bindHost({ workspaceId: "workspace 1", spaceIds: ["default"] } as Pick<ConsolePluginContext, "workspaceId" | "spaceIds"> as ConsolePluginContext);
  const originalFetch = globalThis.fetch;
  let requested = "";
  globalThis.fetch = async (input) => {
    requested = String(input);
    return new Response(
      JSON.stringify({
        spaces: [
          { id: "default", name: "Default" },
          { id: "research", name: "Research" },
        ],
      }),
      {
        status: 200,
        headers: { "content-type": "application/json" },
      },
    );
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  assert.deepEqual(await artisanClient.listSpaces(), [
    { id: "default", name: "Default" },
    { id: "research", name: "Research" },
  ]);
  assert.equal(requested, "/api/spaces?workspaceId=workspace%201");
});

test("listSpaces does not turn an unavailable console list into a Default-only picker", async (t) => {
  bindHost({ workspaceId: "workspace-1", spaceIds: [] } as Pick<ConsolePluginContext, "workspaceId" | "spaceIds"> as ConsolePluginContext);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("unavailable", { status: 503 });
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  await assert.rejects(() => artisanClient.listSpaces(), /Unable to load Spaces/);
});
