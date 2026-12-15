import { Effect, Layer, ManagedRuntime } from "effect";
import { pluginDatabaseLayer, readPluginBootstrap, runPlugin, type PluginDatabase as Sql } from "@twodb/plugin-sdk/server";
import { PluginDatabase } from "@twodb/plugin-sdk/server";
import { runMigrations } from "./migrations.js";
import { handlers } from "./handlers.js";
import { kineticHttp } from "./http.js";
import { startEngine } from "./engine.js";
import { disposeHostClient, initHostClient } from "./clients.js";

const bootstrap = await readPluginBootstrap();
if (!bootstrap.invocationKey) throw new Error("Kinetic requires the host invocation verification key");
const database = pluginDatabaseLayer(bootstrap);
// Migrations run once at boot on a scoped runtime; handlers get the pool through `runPlugin`'s layer.
await Effect.runPromise(Effect.scoped(runMigrations().pipe(Effect.provide(database)) as Effect.Effect<unknown, never, never>));

// The engine (executor + trigger poller + worker loop) resolves the same PgClient service the
// handlers use, so SQL and engine work share one pool.
const runtime = ManagedRuntime.make(Layer.provideMerge(Layer.empty, database) as unknown as Layer.Layer<never, never, never>);
const sql = (await runtime.runPromise(PluginDatabase as unknown as Effect.Effect<Sql, never, never>)) as Sql;
initHostClient(bootstrap);
const engine = await startEngine(sql, bootstrap);

await runPlugin({
  definition: { id: "kinetic", version: "1.0.0", handlers },
  layer: database,
  http: (request, response, context) => kineticHttp(request, response, context),
  websocket: {
    handleUpgrade: (_request, socket) => {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
    },
    close: async () => {
      engine.stop();
      await disposeHostClient();
      await runtime.dispose();
    },
  },
});
