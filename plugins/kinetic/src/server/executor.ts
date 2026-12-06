import { Effect } from "effect";
import { PluginDatabase, type PluginDatabase as Sql } from "@twodb/plugin-sdk/server";
import type { PluginInvocation } from "@twodb/plugin-protocol";
import { resolveMapping, topologicalNodes, validateJson } from "./definition.js";
import * as repo from "./repository.js";
import type { ExecutionRow, NodeExecutionRow, WorkflowRow } from "./repository.js";
import type { Execution, NodeExecution, NodeResult, WorkflowDefinition, WorkflowNode } from "./domain.js";
import * as clients from "./clients.js";

/**
 * Durable workflow executor (ported from apps/twoloop/src/executor.ts to the plugin's own PG database).
 * Promise-driven core — bridge calls and node polling are async by nature; SQL goes through the
 * plugin's `PluginDatabase` client via `Effect.runPromise`. Every transition is persisted first, so
 * an interrupted run resumes from its last durable state (the sweeper re-queues stale 'running' rows).
 */

const json = (v: unknown) => JSON.stringify(v ?? null);
const parse = (v: string | null) => (v ? JSON.parse(v) : null);
const now = () => new Date();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface ExecutorDeps {
  readonly sql: Sql;
  /** Minted background invocations for bridge calls (nodes run after the triggering RPC returns). */
  readonly invocationFor: (workspaceId: string) => PluginInvocation;
}

export interface ExecutionOptions {
  version?: number;
  dedupeKey?: string;
  parentExecutionId?: string;
  parentNodeExecutionId?: string;
}

export interface Executor {
  createExecution(workflow: WorkflowRow, definition: WorkflowDefinition, trigger: unknown, input: unknown, opts?: ExecutionOptions): Promise<ExecutionRow>;
  start(executionId: string): Promise<void>;
  node(nodeExecutionId: string): Promise<void>;
  scheduleReady(executionId: string): Promise<void>;
  cancel(workspaceId: string, executionId: string): Promise<boolean>;
  executionRow(workspaceId: string, executionId: string): Promise<ExecutionRow | null>;
  detail(workspaceId: string, executionId: string): Promise<Execution | null>;
  nodes(executionId: string): Promise<NodeExecutionRow[]>;
}

export function createExecutor(deps: ExecutorDeps): Executor {
  const { sql, invocationFor } = deps;
  const run = <A>(effect: Effect.Effect<A, unknown>) => Effect.runPromise(effect) as Promise<A>;

  const createExecution: Executor["createExecution"] = async (workflow, definition, trigger, input, opts = {}) => {
    if (opts.dedupeKey) {
      const existing = await run(repo.engine.findDedupe(sql, workflow.workspace_id, opts.dedupeKey));
      if (existing) return existing;
    }
    const id = repo.newId();
    const row: ExecutionRow = {
      id,
      workspace_id: workflow.workspace_id,
      space_id: workflow.space_id,
      workflow_id: workflow.id,
      version: opts.version ?? definition.version ?? workflow.published_version ?? workflow.draft_version,
      definition_json: json({ ...definition, version: opts.version ?? definition.version }),
      status: "queued",
      trigger_json: json(trigger),
      input_json: json(input),
      output_json: null,
      error_json: null,
      dedupe_key: opts.dedupeKey ?? null,
      parent_execution_id: opts.parentExecutionId ?? null,
      parent_node_execution_id: opts.parentNodeExecutionId ?? null,
      created_at: now(),
      started_at: null,
      finished_at: null,
    };
    try {
      await run(repo.engine.insertExecution(sql, row));
    } catch (e) {
      if (opts.dedupeKey) {
        const existing = await run(repo.engine.findDedupe(sql, workflow.workspace_id, opts.dedupeKey));
        if (existing) return existing;
      }
      throw e;
    }
    return row;
  };

  const start: Executor["start"] = async (executionId) => {
    const ex = await run(repo.executions.row(sql, "", executionId)).catch(() => null);
    const rows = await run(sql`select * from execution where id = ${executionId} limit 1`).catch(() => [] as ExecutionRow[]);
    const execution = (rows as ExecutionRow[])[0];
    if (!execution || !["queued", "running"].includes(execution.status)) return;
    const existing = await nodes(execution.id);
    if (!existing.length) {
      const def = parse(execution.definition_json) as WorkflowDefinition;
      const nodeRows: NodeExecutionRow[] = def.nodes.map((n) => ({
        id: repo.newId(),
        workspace_id: execution.workspace_id,
        execution_id: execution.id,
        node_id: n.id,
        node_key: n.key,
        name: n.name,
        type: n.type,
        config_json: json(n),
        status: n.type === "trigger" ? "pending" : "blocked",
        input_json: null,
        output_json: null,
        error_json: null,
        logs_json: "[]",
        external_json: "{}",
        attempts: 0,
        max_attempts: Math.max(1, Math.min(5, n.retry?.maxAttempts ?? 1)),
        created_at: now(),
        started_at: null,
        finished_at: null,
      }));
      await run(repo.engine.insertNodeExecutions(sql, nodeRows));
    }
    await run(repo.engine.markRunning(sql, execution.id));
    const def = parse(execution.definition_json) as WorkflowDefinition;
    for (const n of def.nodes.filter((n) => n.type === "trigger")) {
      const row = (await nodes(execution.id)).find((x) => x.node_id === n.id);
      if (row && row.status === "pending") await run(repo.engine.completeTrigger(sql, row.id, execution.trigger_json));
    }
    await scheduleReady(execution.id);
  };

  const nodes: Executor["nodes"] = async (executionId) => [...(await run(repo.nodeRows(sql, executionId)).catch(() => [] as NodeExecutionRow[]))];

  const node: Executor["node"] = async (nodeExecutionId) => {
    const ne = (await run(repo.nodeExecutions.row(sql, nodeExecutionId)).catch(() => null)) as NodeExecutionRow | null;
    if (!ne || !["queued", "running"].includes(ne.status)) return;
    const rows = await run(sql`select * from execution where id = ${ne.execution_id} limit 1`).catch(() => [] as ExecutionRow[]);
    const ex = (rows as ExecutionRow[])[0];
    if (!ex || ex.status === "cancelled") return;
    const def = parse(ex.definition_json) as WorkflowDefinition;
    const node = def.nodes.find((n) => n.id === ne.node_id);
    if (!node) return;
    const siblings = await nodes(ex.id);
    const outputs = Object.fromEntries(siblings.filter((n) => n.status === "succeeded").map((n) => [n.node_key, { output: parse(n.output_json) }]));
    const mappingContext = {
      trigger: parse(ex.trigger_json),
      input: parse(ex.input_json),
      nodes: outputs,
      execution: { id: ex.id, workflowId: ex.workflow_id, version: ex.version },
    };
    let input: unknown;
    try {
      input = resolveMapping(node.input ?? {}, mappingContext);
    } catch (e) {
      await run(repo.engine.failNode(sql, ne.id, "failed", json({ message: (e as Error).message })));
      await scheduleReady(ex.id);
      return;
    }
    const attempt = ne.attempts + 1;
    await run(repo.engine.startNode(sql, ne.id, json(input), attempt));
    try {
      const result = await invoke(node, input, ex, ne, mappingContext);
      const schemaErrors = validateJson(result.output, node.outputSchema);
      if (schemaErrors.length) throw new Error(schemaErrors.join("; "));
      await run(repo.engine.finishNode(sql, ne.id, json(result.output), json(result.logs ?? []), json(result.external ?? {})));
      await scheduleReady(ex.id);
    } catch (e) {
      const retry = attempt < ne.max_attempts;
      await run(repo.engine.failNode(sql, ne.id, retry ? "queued" : "failed", json({ message: e instanceof Error ? e.message : String(e) })));
      if (retry) await sleep(node.retry?.backoffMs ?? 1000);
      await scheduleReady(ex.id);
    }
  };

  async function invoke(node: WorkflowNode, input: unknown, ex: ExecutionRow, ne: NodeExecutionRow, mappingContext: any): Promise<NodeResult> {
    const invocation = invocationFor(ex.workspace_id);
    if (node.type === "output") return { output: input };
    if (node.type === "connector") {
      const params = resolveMapping(node.config.params ?? {}, mappingContext) as Record<string, unknown>;
      const output = await clients.invokeConnectorTool(invocation, node.config.instanceId, node.config.command, params, node.timeoutMs ?? 60_000);
      return { output, external: { instanceId: node.config.instanceId, command: node.config.command } };
    }
    if (node.type === "script") return runScript(node, input, ex, invocation);
    if (node.type === "agent") {
      const prompt = resolveMapping(node.config.prompt, mappingContext) as string;
      const created = await clients.startHeadlessRun(invocation, {
        agentId: node.config.agentId,
        spaceId: ex.space_id,
        prompt,
        input,
        outputSchema: node.outputSchema,
        tools: Array.isArray(node.config.tools) ? node.config.tools : undefined,
        metadata: { executionId: ex.id, nodeExecutionId: ne.id },
      });
      const deadline = Date.now() + (node.timeoutMs ?? 15 * 60_000);
      while (Date.now() < deadline) {
        const current = await clients.getHeadlessRun(invocation, created.id);
        if (["succeeded", "failed", "cancelled"].includes(current.status)) {
          if (current.status !== "succeeded") throw new Error(current.error?.message ?? `Agent ${current.status}`);
          return { output: current.output, external: { runId: created.id, sessionId: current.sessionId, usage: current.usage } };
        }
        const parent = await run(repo.executions.row(sql, ex.workspace_id, ex.id)).catch(() => null);
        if (parent?.status === "cancelled") {
          await clients.cancelHeadlessRun(invocation, created.id);
          throw new Error("Execution cancelled");
        }
        await sleep(1500);
      }
      throw new Error("Agent run timed out");
    }
    if (node.type === "subworkflow") {
      const childRows = await run(sql`select * from workflow where id = ${node.config.workflowId} and workspace_id = ${ex.workspace_id} limit 1`).catch(
        () => [] as WorkflowRow[],
      );
      const childWorkflow = (childRows as WorkflowRow[])[0];
      if (!childWorkflow?.published_version) throw new Error("Subworkflow is missing or unpublished");
      const childDef = await run(repo.versionOf(sql, childWorkflow, node.config.version ?? childWorkflow.published_version!)).catch(() => null);
      if (!childDef) throw new Error("Subworkflow version not found");
      const childInput = resolveMapping(node.config.input ?? input, mappingContext);
      const child = await createExecution(
        childWorkflow,
        childDef,
        { type: "subworkflow", parentExecutionId: ex.id, parentNodeExecutionId: ne.id },
        childInput,
        { version: childDef.version ?? childWorkflow.published_version!, parentExecutionId: ex.id, parentNodeExecutionId: ne.id },
      );
      const deadline = Date.now() + (node.timeoutMs ?? 15 * 60_000);
      while (Date.now() < deadline) {
        const current = await run(repo.executions.row(sql, ex.workspace_id, child.id)).catch(() => null);
        if (!current) throw new Error("Subworkflow execution vanished");
        if (["succeeded", "failed", "cancelled"].includes(current.status)) {
          if (current.status !== "succeeded") throw new Error(parse(current.error_json)?.message ?? `Subworkflow ${current.status}`);
          return { output: parse(current.output_json), external: { executionId: child.id } };
        }
        await sleep(500);
      }
      throw new Error("Subworkflow timed out");
    }
    throw new Error(`Unsupported node type ${node.type}`);
  }

  async function runScript(node: WorkflowNode, input: unknown, ex: ExecutionRow, invocation: PluginInvocation): Promise<NodeResult> {
    const runners = await clients.listRunners(invocation);
    const online = runners.find((r) => r.status === "online");
    if (!online) throw new Error("No online Dispatch runner for script execution");
    const payload = { input, trigger: parse(ex.trigger_json), context: { executionId: ex.id, nodeId: node.id } };
    const timeoutMs = Math.min(node.timeoutMs ?? 60_000, 25_000);
    const res = await clients.runScriptOnRunner(invocation, online.name, node.config.code, payload, timeoutMs);
    const logs = [
      { stream: "stdout", text: res.stdout },
      { stream: "stderr", text: res.stderr },
    ];
    if (res.exitCode !== 0) throw new Error(res.stderr || `Script exited ${res.exitCode}`);
    try {
      return { output: JSON.parse(res.stdout).output, logs, external: { runner: online.name, exitCode: res.exitCode } };
    } catch {
      throw new Error("Script did not produce a JSON result");
    }
  }

  const scheduleReady: Executor["scheduleReady"] = async (executionId) => {
    const rows = await run(sql`select * from execution where id = ${executionId} limit 1`).catch(() => [] as ExecutionRow[]);
    const ex = (rows as ExecutionRow[])[0];
    if (!ex || ["cancelled", "succeeded", "failed"].includes(ex.status)) return;
    const def = parse(ex.definition_json) as WorkflowDefinition;
    const nodeRows = await nodes(executionId);
    for (const node of def.nodes) {
      const row = nodeRows.find((n) => n.node_id === node.id);
      if (!row || row.status !== "blocked") continue;
      const incoming = def.edges.filter((e) => e.target === node.id).map((e) => nodeRows.find((n) => n.node_id === e.source)!);
      if (incoming.some((n) => ["failed", "skipped", "cancelled"].includes(n.status))) {
        await run(repo.engine.skipNode(sql, row.id));
      } else if (incoming.length && incoming.every((n) => n.status === "succeeded")) {
        await run(repo.engine.queueNode(sql, row.id));
      }
    }
    const fresh = await nodes(executionId);
    if (fresh.some((n) => ["queued", "running", "waiting", "pending"].includes(n.status))) return;
    const failed = fresh.find((n) => n.status === "failed");
    const succeeded = fresh.filter((n) => n.status === "succeeded");
    const outputNode = topologicalNodes(def)
      .reverse()
      .map((n) => fresh.find((x) => x.node_id === n.id)!)
      .find((n) => n?.type === "output" && n.status === "succeeded");
    const terminal = topologicalNodes(def)
      .reverse()
      .map((n) => fresh.find((x) => x.node_id === n.id)!)
      .find((n) => n?.status === "succeeded" && !def.edges.some((e) => e.source === n.node_id));
    const output = outputNode ?? terminal;
    await run(
      repo.engine.finishExecution(
        sql,
        executionId,
        failed ? "failed" : "succeeded",
        failed ? null : (output?.output_json ?? "null"),
        failed?.error_json ?? null,
      ),
    );
  };

  const cancel: Executor["cancel"] = async (workspaceId, executionId) => {
    const rows = await run(sql`select id from execution where id = ${executionId} and workspace_id = ${workspaceId} limit 1`).catch(() => [] as any[]);
    if (!(rows as any[])[0]) return false;
    await run(repo.engine.cancel(sql, executionId));
    await run(repo.engine.cancelNodes(sql, executionId));
    return true;
  };

  const executionRow: Executor["executionRow"] = async (workspaceId, executionId) => run(repo.executions.row(sql, workspaceId, executionId)).catch(() => null);

  const detail: Executor["detail"] = async (workspaceId, executionId) => {
    const rows = (await run(
      sql`select e.*, w.name as workflow_name from execution e join workflow w on w.id = e.workflow_id where e.id = ${executionId} and e.workspace_id = ${workspaceId} limit 1`,
    ).catch(() => [] as any[])) as (ExecutionRow & { workflow_name: string })[];
    if (!rows[0]) return null;
    return {
      ...repo.executionOut(rows[0], rows[0].workflow_name),
      definition: parse(rows[0].definition_json),
      nodes: (await nodes(executionId)).map(repo.nodeOut),
    };
  };

  return { createExecution, start, node, scheduleReady, cancel, executionRow, detail, nodes };
}
