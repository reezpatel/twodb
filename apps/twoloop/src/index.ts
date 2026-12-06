import { connectTwoDb } from "@twodb/twodb-core";
import { manifest } from "./manifest.js";
import { buildServer } from "./server.js";
import type { Integrations } from "./types.js";

async function main() {
  const port = Number(process.env.PORT ?? 6412),
    httpUrl = process.env.HTTP_URL ?? `http://localhost:${port}`;
  const twodb = await connectTwoDb({ manifest, httpUrl, skipConnections: true });
  const integrations: Integrations = {
    async call(app, path, ctx, init = {}) {
      const res = await twodb.serviceFetch(app, ctx.workspaceId, path, {
        method: init.method ?? (init.body === undefined ? "GET" : "POST"),
        scopes: ["gateway.act"],
        headers: { "content-type": "application/json", "x-twodb-space-ids": ctx.spaceId },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: AbortSignal.timeout(init.timeoutMs ?? 60_000),
      });
      const text = await res.text();
      let body: any = text;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {}
      return { status: res.status, body };
    },
  };
  const app = await buildServer({ databaseUrl: twodb.config.postgres.connectionString }, integrations);
  await app.listen({ host: "0.0.0.0", port });
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.once(signal, () => {
      void app.close();
      void twodb.close();
    });
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
