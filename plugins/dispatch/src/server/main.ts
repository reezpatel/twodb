import { Effect, Layer, ManagedRuntime } from "effect";
import { pluginDatabaseLayer, readPluginBootstrap, runPlugin } from "@twodb/plugin-sdk/server";
import { runMigrations } from "./migrations.js";
import { DispatchRepositoryLive, DispatchRepository } from "./repository.js";
import { DispatchHubLive } from "./hub.js";
import { handlers } from "./handlers.js";
import { createDispatchWebsocket } from "./websocket.js";

const bootstrap = await readPluginBootstrap();
const database = pluginDatabaseLayer(bootstrap);
await Effect.runPromise(Effect.scoped(runMigrations().pipe(Effect.provide(database)) as Effect.Effect<unknown, never, never>));

const domain = Layer.provide(DispatchRepositoryLive, database);
const layer = Layer.mergeAll(domain, DispatchHubLive);
const socketRuntime = ManagedRuntime.make(layer);
if (!bootstrap.invocationKey) throw new Error("Dispatch requires the host invocation verification key");
const websocket = createDispatchWebsocket(socketRuntime, bootstrap.invocationKey);
const prune = () => socketRuntime.runPromise(Effect.flatMap(DispatchRepository, (repo) => repo.prune(7))).catch(() => undefined);
const pruneTimer = setInterval(prune, 6 * 60 * 60 * 1000);
pruneTimer.unref();
const initialPrune = setTimeout(prune, 30_000);
initialPrune.unref();

await runPlugin({
  definition: { id: "dispatch", version: "1.0.0", handlers },
  layer,
  websocket: {
    handleUpgrade: (request, socket, head) => websocket.handleUpgrade(request, socket, head),
    close: async () => {
      clearInterval(pruneTimer);
      clearTimeout(initialPrune);
      await websocket.close();
      await socketRuntime.dispose();
    },
  },
});
