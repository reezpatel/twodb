import { Effect } from "effect";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import { CurrentInvocation, readPluginBootstrap, runPlugin } from "@twodb/plugin-sdk/server";

const bootstrap = await readPluginBootstrap();
await runPlugin({
  definition: {
    id: bootstrap.pluginId,
    version: bootstrap.version,
    handlers: {
      "version.get": () =>
        Effect.map(CurrentInvocation, (invocation) => ({
          version: bootstrap.version,
          workspaceId: invocation.actor.workspaceId,
          invocationId: invocation.invocationId,
        })),
      "test.failBoot": () => Effect.succeed({ unreachable: true }),
      "test.crash": () =>
        Effect.sync(() => {
          setImmediate(() => process.exit(23));
          return { crashing: true };
        }),
      "process.info": () => Effect.succeed({ pid: process.pid, cwd: process.cwd(), network: "namespace" }),
      "sandbox.probe": () =>
        Effect.tryPromise({
          try: async () => {
            const hostRead = await fs
              .readFile("/etc/hostname", "utf8")
              .then(() => false)
              .catch(() => true);
            const networkDenied = await new Promise((resolve) => {
              const socket = net.createConnection({ host: "127.0.0.1", port: 5432 });
              const timer = setTimeout(() => {
                socket.destroy();
                resolve(true);
              }, 250);
              socket.once("connect", () => {
                clearTimeout(timer);
                socket.destroy();
                resolve(false);
              });
              socket.once("error", () => {
                clearTimeout(timer);
                resolve(true);
              });
            });
            return { hostReadDenied: hostRead, networkDenied };
          },
          catch: () => new Error("probe failed"),
        }),
    },
  },
});
