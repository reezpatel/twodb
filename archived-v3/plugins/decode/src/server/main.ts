import { Effect, Layer, ManagedRuntime } from "effect";
import { pluginClientLayer, pluginDatabaseLayer, readPluginBootstrap, runPlugin } from "@twodb/plugin-sdk/server";
import { runMigrations } from "./migrations.js";
import { DecodeRepository, DecodeRepositoryLive } from "./repository.js";
import { DecodeRuntime, DecodeRuntimeLive } from "./runtime/services.js";
import { handlers } from "./handlers.js";
import { createDecodeWebsocket } from "./websocket.js";
import { editorHttp } from "./editor-http.js";

/** Inspector snapshots are short-lived (see INSPECT_RETENTION_DAYS in handlers/sessions.ts). */
const INSPECT_RETENTION_DAYS = 3;

const bootstrap = await readPluginBootstrap();
if (!bootstrap.invocationKey) throw new Error("Decode requires the host invocation verification key");

// PgClient + PluginClient substrate (runPlugin provides its own PluginClient to the handler runtime again).
const database = Layer.provideMerge(pluginDatabaseLayer(bootstrap), pluginClientLayer(bootstrap));
await Effect.runPromise(Effect.scoped(runMigrations().pipe(Effect.provide(database)) as Effect.Effect<unknown, never, never>));

// One dependency graph shared by RPC handlers and the WebSocket runtime: both resolve the SAME DecodeRuntime
// (room hub, session runner, running set), which is what makes live state consistent across transports.
const repository = Layer.provide(DecodeRepositoryLive, database);
const runtimeLayer = Layer.provide(DecodeRuntimeLive, Layer.mergeAll(repository, pluginClientLayer(bootstrap), database));
const layer = Layer.mergeAll(repository, runtimeLayer);
const socketRuntime = ManagedRuntime.make(layer);
const rt = await socketRuntime.runPromise(DecodeRuntime);

const websocket = createDecodeWebsocket(socketRuntime, bootstrap.invocationKey, bootstrap.pluginId);

// Resume workflow runs that were queued/running when the previous process stopped.
void rt.headless.recover().catch((error) => console.warn(`[decode] headless recovery failed: ${error instanceof Error ? error.message : String(error)}`));

// Collaborators: fail runs a dead process left behind (a RUN is never replayed), then (re)register every collaborator as a
// Toodle bot. Toodle may not be installed/approved yet, so the sync is retried every few minutes (idempotent).
void rt.collab.recover().catch((error) => console.warn(`[decode] collab recovery failed: ${error instanceof Error ? error.message : String(error)}`));
const syncBots = () => rt.collab.syncAll().catch(() => undefined);
const syncTimer = setInterval(syncBots, 5 * 60_000);
syncTimer.unref();
const initialSync = setTimeout(syncBots, 10_000);
initialSync.unref();

// Inspector rounds: purge on boot, then hourly.
const purge = () =>
  socketRuntime
    .runPromise(Effect.flatMap(DecodeRepository, (repo) => repo.purgeInspection(new Date(Date.now() - INSPECT_RETENTION_DAYS * 86_400_000).toISOString())))
    .catch(() => undefined);
const purgeTimer = setInterval(purge, 3_600_000);
purgeTimer.unref();
const initialPurge = setTimeout(purge, 15_000);
initialPurge.unref();

await runPlugin({
  definition: { id: bootstrap.pluginId, version: "1.0.0", handlers },
  layer,
  http: (request, response, context) => editorHttp(request, response, context),
  websocket: {
    handleUpgrade: (request, socket, head) => websocket.handleUpgrade(request, socket, head),
    close: async () => {
      clearInterval(purgeTimer);
      clearInterval(syncTimer);
      clearTimeout(initialSync);
      clearTimeout(initialPurge);
      await websocket.close();
      await socketRuntime.dispose();
    },
  },
});
