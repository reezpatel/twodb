/**
 * Repair plugin database credentials in a running console work dir.
 *
 * `provisionPluginDatabase` rotates a plugin role's password. When that happens for a plugin id that is already
 * installed (e.g. a test ran against the live id), the encrypted connection string in `installed_plugin` and the
 * worker's bootstrap file go stale and the worker dies with `28P01 password authentication failed`.
 *
 *   pnpm --filter @twodb/twodb-console exec tsx scripts/repair-plugin-db.ts <workDir> <pluginId>[,<pluginId>...] [--auth-secret <secret>]
 *
 * Uses the console's own provisioning + crypto modules so the stored ciphertext and bootstrap shape are exact.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { createSqliteDb } from "@twodb/core-data/db";
import { provisionPluginDatabase } from "../src/provisioning/postgres.js";
import { encryptSecret } from "../src/security/secrets.js";
import type { ConsoleDb } from "../src/db/schema.js";

const [workDirArg, idsArg, ...rest] = process.argv.slice(2);
if (!workDirArg || !idsArg) {
  console.error("usage: repair-plugin-db.ts <workDir> <pluginId>[,<pluginId>...] [--auth-secret <secret>]");
  process.exit(2);
}
const workDir = path.resolve(workDirArg);
const ids = idsArg
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const secretFlag = rest.indexOf("--auth-secret");
const authSecret = secretFlag >= 0 ? rest[secretFlag + 1] : (process.env.AUTH_SECRET ?? "");
if (!authSecret) {
  console.error("AUTH_SECRET (env or --auth-secret) is required to re-encrypt the connection string");
  process.exit(2);
}
const adminUrl = process.env.POSTGRES_ADMIN_URL ?? "postgres://twodb:twodb@localhost:5432/twodb";

const db = createSqliteDb<ConsoleDb>({ file: path.join(workDir, "console", "control-plane.sqlite") });
try {
  for (const id of ids) {
    const row = await db.selectFrom("installed_plugin").selectAll().where("id", "=", id).executeTakeFirst();
    if (!row) {
      console.log(`${id}: not installed, skipping`);
      continue;
    }
    const provisioned = await provisionPluginDatabase(adminUrl, id);
    const encryptedUrl = encryptSecret(provisioned.connectionString, authSecret);
    const encryptedKey = encryptSecret(provisioned.dataKey, authSecret);
    await db.updateTable("installed_plugin").set({ pg_connection_string: encryptedUrl, data_key: encryptedKey }).where("id", "=", id).execute();
    // the live generation's bootstrap carries the same credentials to the worker
    const runtimeDir = path.join(workDir, "console", "runtime-secrets");
    const files = (await fs.readdir(runtimeDir).catch(() => [] as string[])).filter((f) => f === `${id}.json` || f.startsWith(`${id}-g`));
    for (const file of files) {
      const full = path.join(runtimeDir, file);
      const bootstrap = JSON.parse(await fs.readFile(full, "utf8"));
      if (!bootstrap.database) continue;
      bootstrap.database = { ...bootstrap.database, connectionString: provisioned.connectionString };
      await fs.writeFile(full, JSON.stringify(bootstrap), { mode: 0o600 });
    }
    await db.updateTable("installed_plugin").set({ restart_count: 0 }).where("id", "=", id).execute();
    console.log(`${id}: credentials rotated (role ${provisioned.role}); ${files.length} bootstrap file(s) updated`);
  }
} finally {
  await db.destroy();
}
