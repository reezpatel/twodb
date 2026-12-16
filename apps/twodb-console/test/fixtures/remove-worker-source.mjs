import { Effect } from "effect";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { PluginClient, readPluginBootstrap, runPlugin } from "@twodb/plugin-sdk/server";

const bootstrap = await readPluginBootstrap();
const dataFile = path.join(bootstrap.dataDir, "state.txt");
await fs.writeFile(dataFile, "initial", { flag: "wx" }).catch((error) => {
  if (error.code !== "EEXIST") throw error;
});

await runPlugin({
  definition: {
    id: bootstrap.pluginId,
    version: bootstrap.version,
    handlers: {
      "state.get": () =>
        Effect.tryPromise({
          try: () => fs.readFile(dataFile, "utf8"),
          catch: () => new Error("state unavailable"),
        }),
      "state.set": () =>
        Effect.tryPromise({
          try: async () => {
            await fs.writeFile(dataFile, "updated");
            return { saved: true };
          },
          catch: () => new Error("state unavailable"),
        }),
      "secret.set": () => Effect.flatMap(PluginClient, (client) => client.secrets.set("remove-test", "still-secret")),
      "secret.get": () => Effect.flatMap(PluginClient, (client) => client.secrets.get("remove-test")),
    },
  },
});
