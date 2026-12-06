import { PgClient } from "@effect/sql-pg";
import type { SqlClient } from "@effect/sql/SqlClient";
export const PluginDatabase = PgClient.PgClient;
export type PluginDatabase = SqlClient;
