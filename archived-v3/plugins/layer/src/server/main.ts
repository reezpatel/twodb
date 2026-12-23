import { Effect, Layer, ManagedRuntime } from "effect";
import { pluginDatabaseLayer, readPluginBootstrap, runPlugin } from "@twodb/plugin-sdk/server";
import { runMigrations } from "./migrations.js";
import { LayerRepositoryLive } from "./repository.js";
import { LayerHub, LayerHubLive, configureHubListener } from "./hub.js";
import { createLayerWebsocket } from "./websocket.js";
import { handlers } from "./handlers.js";
import { layerHttp } from "./http.js";

const bootstrap = await readPluginBootstrap();
if (!bootstrap.database) throw new Error("Layer requires a provisioned plugin database");
const database = pluginDatabaseLayer(bootstrap);
await Effect.runPromise(Effect.scoped(runMigrations().pipe(Effect.provide(database)) as Effect.Effect<unknown, never, never>));

// The hub's dedicated LISTEN connection shares the plugin's own database credentials/schema.
if (bootstrap.database.schema) configureHubListener(bootstrap.database.connectionString, bootstrap.database.schema);

// One shared dependency graph: RPC handlers, the raw HTTP handler and the board socket all resolve the
// SAME Repository + Hub instances (the hub's subscriber registry must be the one the socket writes to).
const layer = Layer.provideMerge(LayerHubLive, LayerRepositoryLive);
const runtime = Layer.provideMerge(layer, database);
const socketRuntime = ManagedRuntime.make(runtime as Layer.Layer<any, never, never>);
if (!bootstrap.invocationKey) throw new Error("Layer requires the host invocation verification key");
const websocket = createLayerWebsocket(socketRuntime, bootstrap.invocationKey, bootstrap.pluginId);
// The hub is a singleton service of the socket runtime: started here, stopped on shutdown.
const hubStart = socketRuntime.runPromise(Effect.flatMap(LayerHub, (hub) => Effect.promise(() => hub.start()))).catch((error) => {
  console.warn("[layer] hub listener failed to start; live fan-out degrades to local flushes", error);
});

await runPlugin({
  definition: { id: "layer", version: "1.0.0", handlers },
  layer: runtime,
  http: (request, response, context) => layerHttp(request, response, context),
  websocket: {
    handleUpgrade: (request, socket, head) => websocket.handleUpgrade(request, socket, head),
    close: async () => {
      await websocket.close();
      await hubStart.catch(() => undefined); // ensure start attempt settled before disposing
      await socketRuntime.dispose().catch(() => undefined);
    },
  },
});

