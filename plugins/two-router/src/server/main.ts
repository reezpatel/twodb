import { Effect, Layer, ManagedRuntime } from "effect";
import { pluginClientLayer, pluginDatabaseLayer, readPluginBootstrap, runPlugin } from "@twodb/plugin-sdk/server";
import { runMigrations } from "./migrations.js";
import { RouterRepository, RouterRepositoryLive } from "./repository.js";
import { CryptoLive } from "./secrets.js";
import { handlers, refreshQuotas } from "./handlers.js";
import { hasQuotaCollector } from "./lib/model-quota.js";
import { createRouterWebsocket } from "./websocket.js";
import { handleHttp } from "./http.js";

const bootstrap = await readPluginBootstrap();
const database = pluginDatabaseLayer(bootstrap);
await Effect.runPromise(Effect.scoped(runMigrations().pipe(Effect.provide(database)) as Effect.Effect<unknown, never, never>));

// PluginClient (host secure store) is provided to the background runtime here, and again by runPlugin for handlers.
const host = pluginClientLayer(bootstrap);
const layer = Layer.provideMerge(RouterRepositoryLive, Layer.provideMerge(CryptoLive, Layer.merge(database, host)));
const background = ManagedRuntime.make(layer);
if (!bootstrap.invocationKey) throw new Error("Two Router requires the host invocation verification key");
const websocket = createRouterWebsocket(background, bootstrap.invocationKey, bootstrap.pluginId);

// No platform cron exists: refresh quota snapshots on an in-process timer (default 5 min) and prune old usage.
const refreshMs = Math.max(30, Number(process.env.TWO_ROUTER_QUOTA_REFRESH_SEC ?? 300)) * 1000;
let sweeping = false;
const sweep = async () => {
  if (sweeping) return;
  sweeping = true;
  try {
    await background.runPromise(
      Effect.gen(function* () {
        const repo = yield* RouterRepository;
        const all = (yield* repo.listAllForSweep()).filter((c) => hasQuotaCollector(c.provider));
        yield* Effect.forEach(
          all,
          (c) =>
            Effect.gen(function* () {
              const live = yield* repo.liveUnscoped(c.id);
              if (live) yield* refreshQuotas(live);
            }).pipe(
              Effect.catchAll((error) =>
                Effect.sync(() => console.warn(`[two-router] quota refresh failed for ${c.name}: ${String(error.message).slice(0, 200)}`)),
              ),
            ),
          { concurrency: 4 },
        );
      }),
    );
  } catch (error) {
    console.warn(`[two-router] quota sweep failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    sweeping = false;
  }
};
const prune = () => background.runPromise(Effect.flatMap(RouterRepository, (repo) => repo.pruneUsage(400))).catch(() => undefined);
const sweepTimer = setInterval(() => void sweep(), refreshMs);
const pruneTimer = setInterval(prune, 24 * 60 * 60 * 1000);
const initial = setTimeout(() => void sweep(), 15_000);
for (const timer of [sweepTimer, pruneTimer, initial]) timer.unref();

await runPlugin({
  definition: { id: "two-router", version: "1.1.0", handlers },
  layer,
  http: handleHttp,
  websocket: {
    handleUpgrade: (request, socket, head) => websocket.handleUpgrade(request, socket, head),
    close: async () => {
      clearInterval(sweepTimer);
      clearInterval(pruneTimer);
      clearTimeout(initial);
      await websocket.close();
      await background.dispose();
    },
  },
});
