import { Effect } from "effect";
import * as path from "node:path";
import * as fs from "node:fs/promises";
import { loadConfig } from "./config.js";
import { createSqliteDb } from "@twodb/core-data/db";
import { migrate } from "./db/store.js";
import type { ConsoleDb } from "./db/schema.js";
import { buildConsoleServer } from "./runtime/server.js";
import { migrateConsoleAuth } from "./identity/auth.js";
import { preinstallMissing, upgradeInstalled } from "./installer/preinstall.js";

const program = Effect.gen(function* () {
  const config = yield* loadConfig;
  yield* Effect.tryPromise(() => fs.mkdir(config.consoleDir, { recursive: true, mode: 0o700 }));
  const db = createSqliteDb<ConsoleDb>({ file: config.sqliteFile });
  yield* Effect.tryPromise(() => migrate(db));
  yield* Effect.tryPromise(() => migrateConsoleAuth(db, config));
  const server = yield* Effect.tryPromise(() => buildConsoleServer(config, db));
  yield* Effect.tryPromise(() => server.processes.restoreInstalled());
  const localWatcher = server.localWatcher;
  if (localWatcher) yield* Effect.tryPromise(() => localWatcher.start());
  const installLocal = (source: string) => server.processes.install(source, "internal");
  const installed = yield* Effect.tryPromise(() => preinstallMissing(db, config.preinstall, installLocal));
  yield* Effect.tryPromise(() => server.app.listen({ host: config.host, port: config.port }));
  console.log(`[console] ${config.consoleUrl} · workDir=${config.workDir}`);
  // Content-hashing a plugin takes seconds, so upgrades of already-installed plugins run after the console is serving.
  void upgradeInstalled(installed, installLocal);
  const shutdown = () => {
    void server.app
      .close()
      .then(() => db.destroy())
      .finally(() => process.exit(0));
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
});

Effect.runPromise(program).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
