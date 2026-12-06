import { Effect, Layer, ManagedRuntime } from "effect";
import { pluginClientLayer, pluginDatabaseLayer, readPluginBootstrap, runPlugin } from "@twodb/plugin-sdk/server";
import { runMigrations } from "./migrations.js";
import { HubLive } from "./hub.js";
import { handlers } from "./handlers.js";
import { createToodleWebsocket } from "./websocket.js";
import { deliverDue } from "./runtime.js";

const bootstrap = await readPluginBootstrap();
const database = pluginDatabaseLayer(bootstrap);
// Migrations run once at boot on a scoped runtime; handlers get the pool through `runPlugin`'s layer.
await Effect.runPromise(Effect.scoped(runMigrations().pipe(Effect.provide(database)) as Effect.Effect<unknown, never, never>));

const PluginClientLive = pluginClientLayer(bootstrap);
const layer = Layer.mergeAll(database, HubLive);
const socketRuntime = ManagedRuntime.make(Layer.mergeAll(layer, PluginClientLive));
if (!bootstrap.invocationKey) throw new Error("Toodle requires the host invocation verification key");
const websocket = createToodleWebsocket(socketRuntime, bootstrap.invocationKey);

// Durable delivery of human → runtime-bot events (decode collaborators): poll the outbox, push over the bridge.
let delivering = false;
const deliverTimer = setInterval(() => {
  if (delivering) return;
  delivering = true;
  void socketRuntime
    .runPromise(deliverDue)
    .catch((error) => console.warn(`[toodle] runtime delivery failed: ${error instanceof Error ? error.message : String(error)}`))
    .finally(() => {
      delivering = false;
    });
}, 1_000);
deliverTimer.unref();

await runPlugin({
  definition: { id: "toodle", version: "1.0.0", handlers },
  layer,
  websocket: {
    handleUpgrade: (request, socket, head) => websocket.handleUpgrade(request, socket, head),
    close: async () => {
      clearInterval(deliverTimer);
      await websocket.close();
      await socketRuntime.dispose();
    },
  },
});
