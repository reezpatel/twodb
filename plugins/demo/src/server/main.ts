import { Effect, Layer } from "effect";
import { runPlugin, readPluginBootstrap, pluginDatabaseLayer } from "@twodb/plugin-sdk/server";
import { runMigrations } from "../migrations.js";
import { createNote, listNotes, attachmentLink, getPreference } from "../handlers.js";

const bootstrap = await readPluginBootstrap();
const runtimeLayer = Layer.mergeAll(pluginDatabaseLayer(bootstrap));
await Effect.runPromise(Effect.scoped(runMigrations().pipe(Effect.provide(runtimeLayer)) as Effect.Effect<unknown, never, never>));
await runPlugin({
  definition: {
    id: "demo",
    version: "1.0.0",
    handlers: { "notes.list": listNotes, "notes.create": createNote, "notes.attachmentLink": attachmentLink, "preferences.get": getPreference },
  },
});
