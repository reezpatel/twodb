import { Effect, Fiber, Layer, ManagedRuntime } from "effect";
import { issuePluginInvocation, pluginDatabaseLayer, pluginClientLayer, readPluginBootstrap, runPlugin } from "@twodb/plugin-sdk/server";
import { runMigrations } from "./db/migrations.js";
import { ToolkitRepositoryLive } from "./repository.js";
import { BroadcastHubLive } from "./hub.js";
import { ToolkitHostLive } from "./host.js";
import { TwodbCatalogLive } from "./twodb-catalog.js";
import { startPoller } from "./poller.js";
import { handlers } from "./handlers.js";
import { toolkitHttp } from "./http.js";

const bootstrap = await readPluginBootstrap();
// The PgClient + PluginClient substrate (PluginClient is provided again by runPlugin's platform).
const database = Layer.provideMerge(pluginDatabaseLayer(bootstrap), pluginClientLayer(bootstrap));
await Effect.runPromise(Effect.scoped(runMigrations().pipe(Effect.provide(database)) as Effect.Effect<unknown, never, never>));

// A single shared dependency graph: every consumer (RPC handlers, the poller, and raw HTTP/SSE)
// resolves the SAME service instances — the SSE fan-out depends on one BroadcastHub registry.
const repository = Layer.provide(ToolkitRepositoryLive, database);
const hub = Layer.provide(BroadcastHubLive, Layer.mergeAll(repository, database));
const host = Layer.provide(ToolkitHostLive, Layer.mergeAll(repository, hub, database));
const layer = Layer.mergeAll(repository, hub, host, TwodbCatalogLive);
const runtime = ManagedRuntime.make(layer);

// Background poller: the plugin signs short-lived workspace invocations with the host-issued
// bootstrap key; the console verifies and re-binds them (caller plugin/toolkit) before any
// capability runs, so the poller's bridge/presign/event calls act as toolkit on that workspace.
const pollerFiber = await runtime.runPromise(startPoller((workspaceId) => issuePluginInvocation(bootstrap, { workspaceId, deadlineMs: 5 * 60_000 })));

await runPlugin({
  definition: { id: "toolkit", version: "1.0.0", handlers },
  layer,
  http: (request, response, context) => toolkitHttp(request, response, context.run),
  websocket: {
    handleUpgrade: (_request, socket) => {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
    },
    close: async () => {
      await runtime.runPromise(Fiber.interrupt(pollerFiber)).catch(() => undefined);
      await runtime.dispose();
    },
  },
});

