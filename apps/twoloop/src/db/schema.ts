import type { Kysely } from "@twodb/core-data/db";
import { sql } from "kysely";

export interface WorkflowRow {
  id: string;
  workspace_id: string;
  space_id: string;
  name: string;
  description: string | null;
  enabled: number;
  draft_version: number;
  published_version: number | null;
  input_schema_json: string | null;
  output_schema_json: string | null;
  created_at: string;
  updated_at: string;
}
export interface VersionRow {
  id: string;
  workflow_id: string;
  workspace_id: string;
  version: number;
  definition_json: string;
  created_at: string;
}
export interface ExecutionRow {
  id: string;
  workspace_id: string;
  space_id: string;
  workflow_id: string;
  version: number;
  definition_json: string;
  status: string;
  trigger_json: string;
  input_json: string;
  output_json: string | null;
  error_json: string | null;
  dedupe_key: string | null;
  parent_execution_id: string | null;
  parent_node_execution_id: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}
export interface NodeExecutionRow {
  id: string;
  workspace_id: string;
  execution_id: string;
  node_id: string;
  node_key: string;
  name: string;
  type: string;
  config_json: string;
  status: string;
  input_json: string | null;
  output_json: string | null;
  error_json: string | null;
  logs_json: string;
  external_json: string;
  attempts: number;
  max_attempts: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}
export interface TwoLoopDb {
  workflow: WorkflowRow;
  workflow_version: VersionRow;
  execution: ExecutionRow;
  node_execution: NodeExecutionRow;
}

export async function applySchema(db: Kysely<TwoLoopDb>) {
  await db.schema
    .createTable("workflow")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("workspace_id", "text", (c) => c.notNull())
    .addColumn("space_id", "text", (c) => c.notNull())
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("description", "text")
    .addColumn("enabled", "integer", (c) => c.notNull().defaultTo(1))
    .addColumn("draft_version", "integer", (c) => c.notNull())
    .addColumn("published_version", "integer")
    .addColumn("input_schema_json", "text")
    .addColumn("output_schema_json", "text")
    .addColumn("created_at", "text", (c) => c.notNull())
    .addColumn("updated_at", "text", (c) => c.notNull())
    .execute();
  await db.schema.createIndex("workflow_scope").ifNotExists().on("workflow").columns(["workspace_id", "space_id"]).execute();
  await db.schema
    .createTable("workflow_version")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("workflow_id", "text", (c) => c.notNull().references("workflow.id").onDelete("cascade"))
    .addColumn("workspace_id", "text", (c) => c.notNull())
    .addColumn("version", "integer", (c) => c.notNull())
    .addColumn("definition_json", "text", (c) => c.notNull())
    .addColumn("created_at", "text", (c) => c.notNull())
    .execute();
  await db.schema.createIndex("workflow_version_unique").ifNotExists().unique().on("workflow_version").columns(["workflow_id", "version"]).execute();
  await db.schema
    .createTable("execution")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("workspace_id", "text", (c) => c.notNull())
    .addColumn("space_id", "text", (c) => c.notNull())
    .addColumn("workflow_id", "text", (c) => c.notNull())
    .addColumn("version", "integer", (c) => c.notNull())
    .addColumn("definition_json", "text", (c) => c.notNull())
    .addColumn("status", "text", (c) => c.notNull())
    .addColumn("trigger_json", "text", (c) => c.notNull())
    .addColumn("input_json", "text", (c) => c.notNull())
    .addColumn("output_json", "text")
    .addColumn("error_json", "text")
    .addColumn("dedupe_key", "text")
    .addColumn("parent_execution_id", "text")
    .addColumn("parent_node_execution_id", "text")
    .addColumn("created_at", "text", (c) => c.notNull())
    .addColumn("started_at", "text")
    .addColumn("finished_at", "text")
    .execute();
  await db.schema.createIndex("execution_workflow").ifNotExists().on("execution").columns(["workspace_id", "workflow_id", "created_at"]).execute();
  await db.schema
    .createIndex("execution_dedupe")
    .ifNotExists()
    .unique()
    .on("execution")
    .columns(["workspace_id", "dedupe_key"])
    .where(sql<boolean>`dedupe_key is not null`)
    .execute();
  await db.schema
    .createTable("node_execution")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("workspace_id", "text", (c) => c.notNull())
    .addColumn("execution_id", "text", (c) => c.notNull().references("execution.id").onDelete("cascade"))
    .addColumn("node_id", "text", (c) => c.notNull())
    .addColumn("node_key", "text", (c) => c.notNull())
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("type", "text", (c) => c.notNull())
    .addColumn("config_json", "text", (c) => c.notNull())
    .addColumn("status", "text", (c) => c.notNull())
    .addColumn("input_json", "text")
    .addColumn("output_json", "text")
    .addColumn("error_json", "text")
    .addColumn("logs_json", "text", (c) => c.notNull())
    .addColumn("external_json", "text", (c) => c.notNull())
    .addColumn("attempts", "integer", (c) => c.notNull())
    .addColumn("max_attempts", "integer", (c) => c.notNull())
    .addColumn("created_at", "text", (c) => c.notNull())
    .addColumn("started_at", "text")
    .addColumn("finished_at", "text")
    .execute();
  await db.schema.createIndex("node_execution_unique").ifNotExists().unique().on("node_execution").columns(["execution_id", "node_id"]).execute();
  await db.schema.createIndex("node_execution_parent").ifNotExists().on("node_execution").columns(["workspace_id", "execution_id"]).execute();
}
