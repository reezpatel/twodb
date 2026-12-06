import { Effect, Layer } from "effect";
import { pluginClientLayer, pluginDatabaseLayer, readPluginBootstrap, runPlugin } from "@twodb/plugin-sdk/server";
import { loadMailPolicy, MailPolicyStoreLive } from "./config.js";
import { runMigrations } from "./migrations.js";
import { MailProvider, MailProviderLive } from "./provider.js";
import { MailSecretsLive } from "./secrets.js";
import { handlers } from "./handlers.js";

const bootstrap = await readPluginBootstrap();
const policy = await loadMailPolicy(bootstrap.dataDir);
const platform = Layer.provideMerge(pluginDatabaseLayer(bootstrap), pluginClientLayer(bootstrap));
await Effect.runPromise(Effect.scoped(runMigrations().pipe(Effect.provide(platform)) as Effect.Effect<unknown, never, never>));

const secrets = Layer.provide(MailSecretsLive, platform);
const layer = Layer.mergeAll(platform, secrets, MailPolicyStoreLive(bootstrap.dataDir, policy), Layer.succeed(MailProvider, MailProviderLive));
await runPlugin({
  definition: { id: "twomail", version: "1.0.0", handlers },
  layer,
});
