import { Effect, Layer } from "effect";
import { pluginClientLayer, pluginDatabaseLayer, readPluginBootstrap, runPlugin } from "@twodb/plugin-sdk/server";
import { EngageConfigLive, loadMailPolicy, MailPolicyStoreLive } from "./config.js";
import { runMigrations } from "./migrations.js";
import { ImapProvider, ImapProviderLive } from "./providers/imap.js";
import { EngageSecretsLive } from "./secrets.js";
import { handlers } from "./handlers.js";

const bootstrap = await readPluginBootstrap();
const policy = await loadMailPolicy(bootstrap.dataDir);
const platform = Layer.provideMerge(pluginDatabaseLayer(bootstrap), pluginClientLayer(bootstrap));
await Effect.runPromise(Effect.scoped(runMigrations().pipe(Effect.provide(platform)) as Effect.Effect<unknown, never, never>));

const secrets = Layer.provide(EngageSecretsLive, platform);
const config = Layer.provide(EngageConfigLive, platform);
const layer = Layer.mergeAll(platform, secrets, config, MailPolicyStoreLive(bootstrap.dataDir, policy), Layer.succeed(ImapProvider, ImapProviderLive));
await runPlugin({ definition: { id: "engage", version: "1.0.0", handlers }, layer });
