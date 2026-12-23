import { Effect } from "effect";
import { pluginDatabaseLayer, readPluginBootstrap, runPlugin } from "@twodb/plugin-sdk/server";
import { runMigrations } from "./migrations.js";
import { handlers } from "./handlers.js";

const bootstrap = await readPluginBootstrap();
if (!bootstrap.database) throw new Error("Tactick requires the plugin database resource");
const database = pluginDatabaseLayer(bootstrap);
// Migrations run once at boot on a scoped runtime; handlers get the pool through `runPlugin`'s layer.
await Effect.runPromise(Effect.scoped(runMigrations().pipe(Effect.provide(database)) as Effect.Effect<unknown, never, never>));

await runPlugin({
  definition: { id: "tactick", version: "1.0.0", handlers },
  layer: database,
});
