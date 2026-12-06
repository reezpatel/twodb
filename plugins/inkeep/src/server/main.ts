import { Effect } from "effect";
import { pluginDatabaseLayer, readPluginBootstrap, runPlugin } from "@twodb/plugin-sdk/server";
import { runMigrations } from "./migrations.js";
import { handlers } from "./handlers.js";
import { inkeepHttp } from "./http.js";

const bootstrap = await readPluginBootstrap();
if (!bootstrap.database) throw new Error("Inkeep requires a provisioned plugin database");
const database = pluginDatabaseLayer(bootstrap);
// Migrations run once at boot on a scoped runtime; handlers get the pool through `runPlugin`'s layer.
await Effect.runPromise(Effect.scoped(runMigrations().pipe(Effect.provide(database)) as Effect.Effect<unknown, never, never>));

await runPlugin({
  definition: { id: "inkeep", version: "1.0.0", handlers },
  layer: database,
  http: (request, response, context) => inkeepHttp(request, response, context),
});

