import { Effect, Layer } from "effect";
import {
  issuePluginInvocation,
  pluginDatabaseLayer,
  PluginDatabase,
  readPluginBootstrap,
  runPlugin,
  type PluginDatabase as Database,
} from "@twodb/plugin-sdk/server";
import { BlobStore } from "./blobs.js";
import { createHandlers, maxZipBytes, publishZip } from "./handlers.js";
import { createZipRoute } from "./http.js";
import { runMigrations } from "./migrations.js";
import { SiteResolver } from "./resolver.js";
import { createPublicHandler } from "./serve.js";
import { loadSettings } from "./settings.js";

const bootstrap = await readPluginBootstrap();
const database = pluginDatabaseLayer(bootstrap);
const withDatabase = <A>(effect: Effect.Effect<A, any, any>) => Effect.runPromise(effect.pipe(Effect.provide(database)) as Effect.Effect<A, any, never>);

await withDatabase(Effect.scoped(runMigrations()));

// The operator's pages domain arrives with the bootstrap (the console owns that setting); the plugin keeps its own copy
// so it can be changed from the plugin's screen without touching the console's environment.
const settings = await withDatabase(loadSettings(bootstrap.site?.sitesDomain));
const blobs = new BlobStore(bootstrap.dataDir, Math.max(256, settings.maxVersionMb * 2));
const db = await withDatabase(Effect.flatMap(PluginDatabase, (client) => Effect.succeed(client as Database)));
const resolver = new SiteResolver(db);
resolver.sitesDomain = settings.sitesDomain || null;

const deps = { blobs, resolver, siteUrl: bootstrap.site?.siteUrl ?? "", seedSitesDomain: bootstrap.site?.sitesDomain };

await runPlugin({
  definition: { id: "publish", version: "1.0.0", handlers: createHandlers(deps) },
  layer: Layer.mergeAll(database, Layer.empty),
  // Raw zip upload: the console gateway authenticated the API key and streams the archive straight through.
  http: async (request, response, context) =>
    await createZipRoute({
      maxZipBytes: () => maxZipBytes(deps),
      publish: (siteId, bytes, options) => publishZip(deps, siteId, bytes, options) as Effect.Effect<unknown, any>,
    })(request, response, { run: context.run, path: context.path, query: context.query }),
  // Anonymous traffic for every host that is not the console's own. A visitor is not a user, so object storage is
  // reached with a plugin-signed invocation for the site's workspace.
  publicHttp: async (request, response, context) => {
    await createPublicHandler({ resolver, blobs })(request, response, {
      ...context,
      invocationFor: (workspaceId) => issuePluginInvocation(bootstrap, { workspaceId, deadlineMs: 30_000 }),
    });
  },
});
