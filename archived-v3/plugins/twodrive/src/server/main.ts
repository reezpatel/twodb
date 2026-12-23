import { Effect } from "effect";
import { pluginDatabaseLayer, readPluginBootstrap, runPlugin } from "@twodb/plugin-sdk/server";
import { Layer } from "effect";
import { handlers } from "./handlers.js";
import { twodriveHttp } from "./http.js";
import { runMigrations } from "./migrations.js";
import { secretsLayer } from "./secrets.js";
import { pluginIdLayer } from "./scope.js";

const bootstrap = await readPluginBootstrap();
const database = pluginDatabaseLayer(bootstrap);
// Migrations run once at boot on a scoped runtime; handlers get the pool through `runPlugin`'s layer.
await Effect.runPromise(Effect.scoped(Effect.provide(runMigrations(), database) as Effect.Effect<unknown, never, never>));

await runPlugin({
  definition: { id: "twodrive", version: "1.0.0", handlers },
  // Only legacy external-S3 secrets need host envelope encryption; managed S3 uses PluginClient.storage.
  layer: Layer.mergeAll(database, secretsLayer, pluginIdLayer(bootstrap.pluginId)),
  http: twodriveHttp,
});
