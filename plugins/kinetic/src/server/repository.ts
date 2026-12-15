import { Effect } from "effect";
import { ulid } from "ulid";
import { PluginDatabase, type PluginDatabase as SqlClient } from "@twodb/plugin-sdk/server";
import { frag, inList, type Fragment } from "./fragment.js";
import type { Execution, Folder, NodeExecution, Workflow, WorkflowDefinition } from "./domain.js";
import type { Scope } from "./errors.js";

export type Db = SqlClient;

// Rows (snake_case straight from Postgres; timestamptz → Date | string).

export interface WorkflowRow {
  id: string;
  workspace_id: string;
  space_id: string;
  folder_id: string | null;
  name: string;
  description: string | null;
  enabled: boolean;
  draft_version: number;
  published_version: number | null;
  input_schema_json: string | null;
  output_schema_json: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface WorkflowVersionRow {
  id: string;
  workflow_id: string;
  workspace_id: string;
  version: number;
  definition_json: string;
  created_at: Date | string;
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
  created_at: Date | string;
  started_at: Date | string | null;
  finished_at: Date | string | null;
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
  created_at: Date | string;
  started_at: Date | string | null;
  finished_at: Date | string | null;
}

const now = () => new Date();
const iso = (v: Date | string | null | undefined) => (v === null || v === undefined ? null : new Date(v).toISOString());
const parse = (v: string | null) => (v ? JSON.parse(v) : null);
const json = (v: unknown) => JSON.stringify(v ?? null);

export const newId = () => ulid();

// --- serializers ---

export function workflowOut(w: WorkflowRow, definition: WorkflowDefinition): Workflow {
  return {
    id: w.id,
    spaceId: w.space_id,
    folderId: w.folder_id ?? null,
    name: w.name,
    description: w.description,
    enabled: Boolean(w.enabled),
    draftVersion: w.draft_version,
    publishedVersion: w.published_version,
    definition,
    inputSchema: parse(w.input_schema_json),
    outputSchema: parse(w.output_schema_json),
    createdAt: iso(w.created_at)!,
    updatedAt: iso(w.updated_at)!,
  };
}

export function executionOut(e: ExecutionRow, workflowName?: string): Execution {
  return {
    id: e.id,
    workflowId: e.workflow_id,
    ...(workflowName === undefined ? {} : { workflowName }),
    version: e.version,
    status: e.status,
    trigger: parse(e.trigger_json),
    input: parse(e.input_json),
    output: parse(e.output_json),
    error: parse(e.error_json),
    parentExecutionId: e.parent_execution_id,
    parentNodeExecutionId: e.parent_node_execution_id,
    createdAt: iso(e.created_at)!,
    startedAt: iso(e.started_at),
    finishedAt: iso(e.finished_at),
  };
}

export function nodeOut(n: NodeExecutionRow): NodeExecution {
  return {
    id: n.id,
    executionId: n.execution_id,
    nodeId: n.node_id,
    nodeKey: n.node_key,
    name: n.name,
    type: n.type,
    status: n.status,
    input: parse(n.input_json),
    output: parse(n.output_json),
    error: parse(n.error_json),
    logs: parse(n.logs_json) ?? [],
    external: parse(n.external_json) ?? {},
    attempts: n.attempts,
    createdAt: iso(n.created_at)!,
    startedAt: iso(n.started_at),
    finishedAt: iso(n.finished_at),
  };
}

/** `where` fragment scoping reads to the workspace and the actor's allowed Spaces (all-Space access → no filter). */
const spaceScope = (scope: Scope): Fragment =>
  frag`workspace_id = ${scope.workspaceId}${scope.allSpaces ? frag`` : frag` and space_id in ${inList(scope.spaceIds)}`}`;

// --- repository (plain `(sql, …) → Effect` functions, like twodoo) ---

export const workflows = {
  list(sql: Db, scope: Scope): Effect.Effect<Workflow[], unknown> {
    return Effect.gen(function* () {
      const rows = yield* sql<WorkflowRow>`select * from workflow where ${spaceScope(scope)} order by updated_at desc`;
      const out: Workflow[] = [];
      for (const row of rows) {
        const def = yield* versionOf(sql, row, row.draft_version);
        if (def) out.push(workflowOut(row, def));
      }
      return out;
    });
  },
  get(sql: Db, scope: Scope, id: string): Effect.Effect<Workflow | null, unknown> {
    return Effect.gen(function* () {
      const row = yield* sql<WorkflowRow>`select * from workflow where id = ${id} and ${spaceScope(scope)} limit 1`;
      if (!row[0]) return null;
      const def = yield* versionOf(sql, row[0], row[0].draft_version);
      return def ? workflowOut(row[0], def) : null;
    });
  },
  row(sql: Db, workspaceId: string, id: string): Effect.Effect<WorkflowRow | null, unknown> {
    return Effect.map(sql<WorkflowRow>`select * from workflow where id = ${id} and workspace_id = ${workspaceId} limit 1`, (rows) => rows[0] ?? null);
  },
  create(
    sql: Db,
    scope: Scope,
    input: {
      name: string;
      description?: string;
      spaceId: string;
      folderId?: string | null;
      enabled?: boolean;
      definition: WorkflowDefinition;
      inputSchema?: unknown;
      outputSchema?: unknown;
    },
  ): Effect.Effect<Workflow, unknown> {
    return Effect.gen(function* () {
      const id = newId(),
        stamp = now(),
        definition = { ...input.definition, version: 1 };
      yield* sql`insert into workflow (id, workspace_id, space_id, folder_id, name, description, enabled, draft_version, input_schema_json, output_schema_json, created_at, updated_at)
        values (${id}, ${scope.workspaceId}, ${input.spaceId}, ${input.folderId ?? null}, ${input.name}, ${input.description ?? null}, ${input.enabled !== false}, 1, ${input.inputSchema === undefined ? null : json(input.inputSchema)}, ${input.outputSchema === undefined ? null : json(input.outputSchema)}, ${stamp}, ${stamp})`;
      yield* sql`insert into workflow_version (id, workflow_id, workspace_id, version, definition_json, created_at)
        values (${newId()}, ${id}, ${scope.workspaceId}, 1, ${json(definition)}, ${stamp})`;
      const row = yield* sql<WorkflowRow>`select * from workflow where id = ${id} limit 1`;
      return workflowOut(row[0]!, definition);
    });
  },
  update(
    sql: Db,
    scope: Scope,
    id: string,
    patch: {
      name?: string;
      description?: string;
      spaceId?: string;
      folderId?: string | null;
      enabled?: boolean;
      definition?: WorkflowDefinition;
      inputSchema?: unknown;
      outputSchema?: unknown;
    },
  ): Effect.Effect<Workflow | null, unknown> {
    return Effect.gen(function* () {
      const current = yield* sql<WorkflowRow>`select * from workflow where id = ${id} and ${spaceScope(scope)} limit 1`;
      const row = current[0];
      if (!row) return null;
      const version = patch.definition ? row.draft_version + 1 : row.draft_version,
        stamp = now(),
        definition = patch.definition ? { ...patch.definition, version } : undefined;
      yield* sql`update workflow set
        name = ${patch.name ?? row.name},
        description = ${patch.description === undefined ? row.description : patch.description},
        space_id = ${patch.spaceId ?? row.space_id},
        folder_id = ${patch.folderId === undefined ? (patch.spaceId && patch.spaceId !== row.space_id ? null : row.folder_id) : patch.folderId},
        enabled = ${patch.enabled === undefined ? row.enabled : patch.enabled},
        draft_version = ${version},
        input_schema_json = ${patch.inputSchema === undefined ? row.input_schema_json : json(patch.inputSchema)},
        output_schema_json = ${patch.outputSchema === undefined ? row.output_schema_json : json(patch.outputSchema)},
        updated_at = ${stamp}
        where id = ${row.id}`;
      if (definition)
        yield* sql`insert into workflow_version (id, workflow_id, workspace_id, version, definition_json, created_at)
          values (${newId()}, ${row.id}, ${row.workspace_id}, ${version}, ${json(definition)}, ${stamp})`;
      const next = yield* sql<WorkflowRow>`select * from workflow where id = ${row.id} limit 1`;
      const def = yield* versionOf(sql, next[0]!, version);
      return def ? workflowOut(next[0]!, def) : null;
    });
  },
  publish(sql: Db, scope: Scope, id: string): Effect.Effect<Workflow | null, unknown> {
    return Effect.gen(function* () {
      const row =
        yield* sql<WorkflowRow>`update workflow set published_version = draft_version, updated_at = ${now()} where id = ${id} and ${spaceScope(scope)} returning *`;
      if (!row[0]) return null;
      const def = yield* versionOf(sql, row[0], row[0].draft_version);
      return def ? workflowOut(row[0], def) : null;
    });
  },
  delete(sql: Db, scope: Scope, id: string): Effect.Effect<boolean, unknown> {
    return Effect.gen(function* () {
      const row = yield* sql<{ id: string }>`delete from workflow where id = ${id} and ${spaceScope(scope)} returning id`;
      return row.length > 0;
    });
  },
};

export interface FolderRow {
  id: string;
  workspace_id: string;
  space_id: string;
  parent_id: string | null;
  name: string;
  created_at: Date | string;
  updated_at: Date | string;
}

export const folderOut = (f: FolderRow): Folder => ({
  id: f.id,
  spaceId: f.space_id,
  parentId: f.parent_id,
  name: f.name,
  createdAt: iso(f.created_at)!,
  updatedAt: iso(f.updated_at)!,
});

export const folders = {
  list(sql: Db, scope: Scope): Effect.Effect<Folder[], unknown> {
    return Effect.map(sql<FolderRow>`select * from workflow_folder where ${spaceScope(scope)} order by name asc`, (rows) => rows.map(folderOut));
  },
  get(sql: Db, scope: Scope, id: string): Effect.Effect<FolderRow | null, unknown> {
    return Effect.map(sql<FolderRow>`select * from workflow_folder where id = ${id} and ${spaceScope(scope)} limit 1`, (rows) => rows[0] ?? null);
  },
  create(sql: Db, scope: Scope, input: { name: string; spaceId: string; parentId?: string | null }): Effect.Effect<Folder, unknown> {
    return Effect.gen(function* () {
      const id = newId(),
        stamp = now();
      yield* sql`insert into workflow_folder (id, workspace_id, space_id, parent_id, name, created_at, updated_at)
        values (${id}, ${scope.workspaceId}, ${input.spaceId}, ${input.parentId ?? null}, ${input.name}, ${stamp}, ${stamp})`;
      const row = yield* sql<FolderRow>`select * from workflow_folder where id = ${id} limit 1`;
      return folderOut(row[0]!);
    });
  },
  update(sql: Db, scope: Scope, id: string, patch: { name?: string; parentId?: string | null }): Effect.Effect<Folder | null, unknown> {
    return Effect.gen(function* () {
      const current = yield* sql<FolderRow>`select * from workflow_folder where id = ${id} and ${spaceScope(scope)} limit 1`;
      const row = current[0];
      if (!row) return null;
      const next = yield* sql<FolderRow>`update workflow_folder set
        name = ${patch.name ?? row.name},
        parent_id = ${patch.parentId === undefined ? row.parent_id : patch.parentId},
        updated_at = ${now()}
        where id = ${id} returning *`;
      return folderOut(next[0]!);
    });
  },
  /** Child folders cascade; workflows inside fall back to the Space root (folder_id set null). */
  delete(sql: Db, scope: Scope, id: string): Effect.Effect<boolean, unknown> {
    return Effect.map(sql<{ id: string }>`delete from workflow_folder where id = ${id} and ${spaceScope(scope)} returning id`, (rows) => rows.length > 0);
  },
};

export function versionOf(sql: Db, w: WorkflowRow, version: number): Effect.Effect<WorkflowDefinition | null, unknown> {
  return Effect.map(
    sql<{ definition_json: string }>`select definition_json from workflow_version where workflow_id = ${w.id} and version = ${version} limit 1`,
    (rows) => (rows[0] ? (JSON.parse(rows[0].definition_json) as WorkflowDefinition) : null),
  );
}

export function publishedVersion(sql: Db, w: WorkflowRow): Effect.Effect<WorkflowDefinition | null, unknown> {
  return w.published_version ? versionOf(sql, w, w.published_version) : Effect.succeed(null);
}

/** All published+enabled workflows (trigger poller + webhook lookup — cross-workspace by design). */
export function enabledPublished(sql: Db): Effect.Effect<Array<{ row: WorkflowRow; definition: WorkflowDefinition }>, unknown> {
  return Effect.gen(function* () {
    const rows = yield* sql<WorkflowRow>`select * from workflow where enabled and published_version is not null`;
    const out: Array<{ row: WorkflowRow; definition: WorkflowDefinition }> = [];
    for (const row of rows) {
      const def = yield* publishedVersion(sql, row);
      if (def) out.push({ row, definition: def });
    }
    return out;
  });
}

export const executions = {
  list(sql: Db, scope: Scope, filter: { workflowId?: string; status?: string; limit?: number }): Effect.Effect<Execution[], unknown> {
    const conditions = [frag`e.workspace_id = ${scope.workspaceId}${scope.allSpaces ? frag`` : frag` and e.space_id in ${inList(scope.spaceIds)}`}`];
    if (filter.workflowId) conditions.push(frag`e.workflow_id = ${filter.workflowId}`);
    if (filter.status) conditions.push(frag`e.status = ${filter.status}`);
    return Effect.map(
      sql<ExecutionRow & { workflow_name: string }>`select e.*, w.name as workflow_name from execution e join workflow w on w.id = e.workflow_id
          where ${frag.join(" and ", false)(conditions)}
          order by e.created_at desc limit ${Math.min(filter.limit ?? 100, 500)}`,
      (rows) => rows.map((r) => executionOut(r, r.workflow_name)),
    );
  },
  get(sql: Db, scope: Scope, id: string): Effect.Effect<Execution | null, unknown> {
    return Effect.gen(function* () {
      const rows = yield* sql<
        ExecutionRow & { workflow_name: string }
      >`select e.*, w.name as workflow_name from execution e join workflow w on w.id = e.workflow_id
        where e.id = ${id} and e.workspace_id = ${scope.workspaceId}${scope.allSpaces ? frag`` : frag` and e.space_id in ${inList(scope.spaceIds)}`} limit 1`;
      if (!rows[0]) return null;
      const nodes = yield* nodeRows(sql, id);
      return { ...executionOut(rows[0], rows[0].workflow_name), definition: parse(rows[0].definition_json), nodes: nodes.map(nodeOut) };
    });
  },
  row(sql: Db, workspaceId: string, id: string): Effect.Effect<ExecutionRow | null, unknown> {
    return Effect.map(sql<ExecutionRow>`select * from execution where id = ${id} and workspace_id = ${workspaceId} limit 1`, (rows) => rows[0] ?? null);
  },
  ofWorkflow(sql: Db, workspaceId: string, workflowId: string) {
    return sql<ExecutionRow>`select * from execution where workspace_id = ${workspaceId} and workflow_id = ${workflowId} order by created_at desc`;
  },
};

export const nodeExecutions = {
  row(sql: Db, id: string): Effect.Effect<NodeExecutionRow | null, unknown> {
    return Effect.map(sql<NodeExecutionRow>`select * from node_execution where id = ${id} limit 1`, (rows) => rows[0] ?? null);
  },
};

export function nodeRows(sql: Db, executionId: string) {
  return sql<NodeExecutionRow>`select * from node_execution where execution_id = ${executionId} order by created_at`;
}

// --- engine writes (direct SQL; the executor module orchestrates) ---

export const engine = {
  insertExecution(sql: Db, row: ExecutionRow): Effect.Effect<void, unknown> {
    return Effect.as(
      sql`insert into execution (id, workspace_id, space_id, workflow_id, version, definition_json, status, trigger_json, input_json, output_json, error_json, dedupe_key, parent_execution_id, parent_node_execution_id, created_at)
        values (${row.id}, ${row.workspace_id}, ${row.space_id}, ${row.workflow_id}, ${row.version}, ${row.definition_json}, ${row.status}, ${row.trigger_json}, ${row.input_json}, null, null, ${row.dedupe_key}, ${row.parent_execution_id}, ${row.parent_node_execution_id}, ${row.created_at})`,
      undefined,
    );
  },
  findDedupe(sql: Db, workspaceId: string, dedupeKey: string): Effect.Effect<ExecutionRow | null, unknown> {
    return Effect.map(
      sql<ExecutionRow>`select * from execution where workspace_id = ${workspaceId} and dedupe_key = ${dedupeKey} limit 1`,
      (rows) => rows[0] ?? null,
    );
  },
  insertNodeExecutions(sql: Db, rows: NodeExecutionRow[]): Effect.Effect<void, unknown> {
    return Effect.forEach(rows, (row) =>
      Effect.as(
        sql`insert into node_execution (id, workspace_id, execution_id, node_id, node_key, name, type, config_json, status, input_json, output_json, error_json, logs_json, external_json, attempts, max_attempts, created_at)
          values (${row.id}, ${row.workspace_id}, ${row.execution_id}, ${row.node_id}, ${row.node_key}, ${row.name}, ${row.type}, ${row.config_json}, ${row.status}, null, null, null, '[]', '{}', 0, ${row.max_attempts}, ${row.created_at})`,
        undefined,
      ),
    ).pipe(Effect.as(undefined));
  },
  markRunning(sql: Db, executionId: string): Effect.Effect<void, unknown> {
    return Effect.as(sql`update execution set status = 'running', started_at = coalesce(started_at, ${now()}) where id = ${executionId}`, undefined);
  },
  completeTrigger(sql: Db, nodeExecutionId: string, triggerJson: string): Effect.Effect<void, unknown> {
    return Effect.as(
      sql`update node_execution set status = 'succeeded', input_json = ${triggerJson}, output_json = ${triggerJson}, started_at = ${now()}, finished_at = ${now()} where id = ${nodeExecutionId}`,
      undefined,
    );
  },
  startNode(sql: Db, nodeExecutionId: string, inputJson: string, attempt: number): Effect.Effect<void, unknown> {
    return Effect.as(
      sql`update node_execution set status = 'running', input_json = ${inputJson}, attempts = ${attempt}, started_at = coalesce(started_at, ${now()}), error_json = null where id = ${nodeExecutionId}`,
      undefined,
    );
  },
  finishNode(sql: Db, nodeExecutionId: string, outputJson: string, logsJson: string, externalJson: string): Effect.Effect<void, unknown> {
    return Effect.as(
      sql`update node_execution set status = 'succeeded', output_json = ${outputJson}, logs_json = ${logsJson}, external_json = ${externalJson}, finished_at = ${now()} where id = ${nodeExecutionId}`,
      undefined,
    );
  },
  failNode(sql: Db, nodeExecutionId: string, status: string, errorJson: string): Effect.Effect<void, unknown> {
    return Effect.as(
      sql`update node_execution set status = ${status}, error_json = ${errorJson}, finished_at = ${status === "queued" ? null : now()} where id = ${nodeExecutionId}`,
      undefined,
    );
  },
  queueNode(sql: Db, nodeExecutionId: string): Effect.Effect<void, unknown> {
    return Effect.as(sql`update node_execution set status = 'queued' where id = ${nodeExecutionId}`, undefined);
  },
  skipNode(sql: Db, nodeExecutionId: string): Effect.Effect<void, unknown> {
    return Effect.as(sql`update node_execution set status = 'skipped', finished_at = ${now()} where id = ${nodeExecutionId}`, undefined);
  },
  finishExecution(sql: Db, executionId: string, status: string, outputJson: string | null, errorJson: string | null): Effect.Effect<void, unknown> {
    return Effect.as(
      sql`update execution set status = ${status}, output_json = ${outputJson}, error_json = ${errorJson}, finished_at = ${now()} where id = ${executionId}`,
      undefined,
    );
  },
  cancel(sql: Db, executionId: string): Effect.Effect<void, unknown> {
    return Effect.as(
      sql`update execution set status = 'cancelled', finished_at = ${now()}, error_json = ${json({ message: "Cancelled by user" })} where id = ${executionId}`,
      undefined,
    );
  },
  cancelNodes(sql: Db, executionId: string): Effect.Effect<void, unknown> {
    return Effect.as(
      sql`update node_execution set status = 'cancelled', finished_at = ${now()} where execution_id = ${executionId} and status in ('pending', 'blocked', 'queued', 'waiting')`,
      undefined,
    );
  },
  webhookTrigger(
    sql: Db,
    publicId: string,
  ): Effect.Effect<Array<{ row: WorkflowRow; definition: WorkflowDefinition; trigger: WorkflowDefinition["nodes"][number] }>, unknown> {
    return Effect.gen(function* () {
      const published = yield* enabledPublished(sql);
      const out: Array<{ row: WorkflowRow; definition: WorkflowDefinition; trigger: WorkflowDefinition["nodes"][number] }> = [];
      for (const { row, definition } of published)
        for (const node of definition.nodes)
          if (node.type === "trigger" && node.config.kind === "webhook" && node.config.publicId === publicId) out.push({ row, definition, trigger: node });
      return out;
    });
  },
};

export const poller = {
  /** Lease the single poller tick for `leaseMs` (only one process runs triggers). */
  tryLease(sql: Db, leaseMs: number): Effect.Effect<boolean, unknown> {
    return Effect.map(
      sql<{
        id: number;
      }>`update poller_heartbeat set workspace_id = null, ticked_at = ${now()} where id = 1 and (ticked_at < ${new Date(Date.now() - leaseMs)} or ticked_at is null) returning id`,
      (rows) => rows.length > 0,
    );
  },
};
