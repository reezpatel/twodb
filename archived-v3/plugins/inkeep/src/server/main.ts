import { Effect, Layer } from "effect";
import { PluginClient, pluginClientLayer, pluginDatabaseLayer, readPluginBootstrap, runPlugin } from "@twodb/plugin-sdk/server";
import { runMigrations } from "./migrations.js";
import { handlers } from "./handlers.js";
import { startFaviconRefresh } from "./favicon-refresh.js";

const bootstrap = await readPluginBootstrap();
if (!bootstrap.database) throw new Error("Inkeep requires a provisioned plugin database");
const database = pluginDatabaseLayer(bootstrap);
// Migrations run once at boot on a scoped runtime; handlers get the pool through `runPlugin`'s layer.
await Effect.runPromise(Effect.scoped(runMigrations().pipe(Effect.provide(database)) as Effect.Effect<unknown, never, never>));

// Background favicon refresh (see favicon-refresh.ts): runs on this process's own timer, outside any
// request, with storage reached through a plugin-signed invocation per workspace. The host client
// opens a socket, so it is built inside a scope that lives as long as the process.
void Effect.runPromise(
  Effect.gen(function* () {
    const client = yield* PluginClient;
    const stop = startFaviconRefresh({
      run: <A, R>(effect: Effect.Effect<A, unknown, R>): Promise<A> => Effect.runPromise(effect.pipe(Effect.provide(database)) as Effect.Effect<A, unknown, never>),
      client,
      bootstrap,
    });
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
    yield* Effect.never;
  }).pipe(Effect.provide(Layer.merge(pluginClientLayer(bootstrap), database)), Effect.scoped),
).catch((error: unknown) => console.warn(`[inkeep] favicon refresh not started: ${error instanceof Error ? error.message : String(error)}`));

await runPlugin({
  definition: { id: "inkeep", version: "1.0.0", handlers },
  layer: database,
});

