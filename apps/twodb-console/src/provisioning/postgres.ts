import { Effect } from "effect";
import { Client } from "pg";
import { randomBytes } from "node:crypto";

const safe = (pluginId: string) => {
  if (!/^[a-z][a-z0-9-]{0,62}$/.test(pluginId)) throw new Error("invalid plugin identifier");
  return pluginId.replace(/-/g, "_");
};

/** Admin connection is used here only; it is never sent to the plugin runtime. */
export async function provisionPluginDatabase(adminUrl: string, pluginId: string) {
  const name = safe(pluginId);
  const schema = `plugin_${name}`;
  const role = `plugin_${name}`;
  const password = randomBytes(24).toString("hex");
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try {
    const existing = await client.query("select 1 from pg_roles where rolname = $1", [role]);
    if (existing.rowCount) await client.query(`alter role ${client.escapeIdentifier(role)} with login password '${password}'`);
    else await client.query(`create role ${client.escapeIdentifier(role)} with login password '${password}'`);
    await client.query(`create schema if not exists ${client.escapeIdentifier(schema)} authorization ${client.escapeIdentifier(role)}`);
    await client.query(`alter schema ${client.escapeIdentifier(schema)} owner to ${client.escapeIdentifier(role)}`);
    await client.query(`grant all on schema ${client.escapeIdentifier(schema)} to ${client.escapeIdentifier(role)}`);
    await client.query(`alter role ${client.escapeIdentifier(role)} set search_path = ${client.escapeIdentifier(schema)}`);
  } finally {
    await client.end();
  }
  const url = new URL(adminUrl);
  url.username = role;
  url.password = password;
  return { schema, role, connectionString: url.toString(), dataKey: randomBytes(32).toString("hex") };
}
