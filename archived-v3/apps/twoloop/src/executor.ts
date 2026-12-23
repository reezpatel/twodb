import { createHash } from "node:crypto";
import { ulid } from "ulid";
import type { Kysely } from "@twodb/core-data/db";
import type { AsyncEngine } from "@twodb/core-async/engine";
import type { ExecutionRow, NodeExecutionRow, TwoLoopDb, WorkflowRow } from "./db/schema.js";
import { resolveMapping, topologicalNodes, validateJson } from "./definition.js";
import type { ExecutionContext, Integrations, WorkflowDefinition, WorkflowNode } from "./types.js";

const now = () => new Date().toISOString();
const parse = (v: string | null) => (v ? JSON.parse(v) : null);
const json = (v: unknown) => JSON.stringify(v ?? null);
const error = (e: unknown) => ({ message: e instanceof Error ? e.message : String(e) });

export class WorkflowExecutor {
  private listeners = new Map<string, Set<() => void>>();
  constructor(
    private db: Kysely<TwoLoopDb>,
    private queue: AsyncEngine["queue"],
    private integrations: Integrations,
  ) {}

  onChange(id: string, fn: () => void): () => void {
    const set = this.listeners.get(id) ?? new Set();
    set.add(fn);
    this.listeners.set(id, set);
    return () => {
      set.delete(fn);
    };
  }
  private changed(id: string) {
    for (const fn of this.listeners.get(id) ?? []) fn();
  }

  async createExecution(
    workflow: WorkflowRow,
    definition: WorkflowDefinition,
    trigger: any,
    input: unknown,
    opts: { version?: number; dedupeKey?: string; parentExecutionId?: string; parentNodeExecutionId?: string } = {},
  ): Promise<ExecutionRow> {
    if (opts.dedupeKey) {
      const existing = await this.db
        .selectFrom("execution")
        .selectAll()
        .where("workspace_id", "=", workflow.workspace_id)
        .where("dedupe_key", "=", opts.dedupeKey)
        .executeTakeFirst();
      if (existing) return existing;
    }
    const id = ulid(),
      timestamp = now();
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
      created_at: timestamp,
      started_at: null,
      finished_at: null,
    };
    try {
      await this.db.insertInto("execution").values(row).execute();
    } catch (e) {
      if (opts.dedupeKey) {
        const existing = await this.db
          .selectFrom("execution")
          .selectAll()
          .where("workspace_id", "=", workflow.workspace_id)
          .where("dedupe_key", "=", opts.dedupeKey)
          .executeTakeFirst();
        if (existing) return existing;
      }
      throw e;
    }
    await this.queue.enqueue("twoloop.execution.start", { executionId: id }, { dedupeKey: `start:${id}`, maxAttempts: 5 });
    return row;
  }

  async start(executionId: string) {
    const ex = await this.execution(executionId);
    if (!ex || !["queued", "running"].includes(ex.status)) return;
    const existing = await this.nodes(executionId);
    if (!existing.length) {
      const def = parse(ex.definition_json) as WorkflowDefinition;
      await this.db
        .insertInto("node_execution")
        .values(
          def.nodes.map((n) => ({
            id: ulid(),
            workspace_id: ex.workspace_id,
            execution_id: ex.id,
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
          })),
        )
        .execute();
    }
    await this.db
      .updateTable("execution")
      .set({ status: "running", started_at: ex.started_at ?? now() })
      .where("id", "=", ex.id)
      .execute();
    const def = parse(ex.definition_json) as WorkflowDefinition;
    for (const n of def.nodes.filter((n) => n.type === "trigger")) {
      const row = (await this.nodes(ex.id)).find((x) => x.node_id === n.id)!;
      if (row.status === "pending")
        await this.db
          .updateTable("node_execution")
          .set({ status: "succeeded", input_json: ex.trigger_json, output_json: ex.trigger_json, started_at: now(), finished_at: now() })
          .where("id", "=", row.id)
          .execute();
    }
    await this.scheduleReady(ex.id);
  }

  async executeNode(nodeExecutionId: string) {
    const ne = await this.db.selectFrom("node_execution").selectAll().where("id", "=", nodeExecutionId).executeTakeFirst();
    if (!ne || !["queued", "running"].includes(ne.status)) return;
    const ex = await this.execution(ne.execution_id);
    if (!ex || ex.status === "cancelled") return;
    const def = parse(ex.definition_json) as WorkflowDefinition;
    const node = def.nodes.find((n) => n.id === ne.node_id)!;
    const siblings = await this.nodes(ex.id);
    const outputs = Object.fromEntries(siblings.filter((n) => n.status === "succeeded").map((n) => [n.node_key, { output: parse(n.output_json) }]));
    const mappingContext = {
      trigger: parse(ex.trigger_json),
      input: parse(ex.input_json),
      nodes: outputs,
      execution: { id: ex.id, workflowId: ex.workflow_id, version: ex.version },
    };
    const input = resolveMapping(node.input ?? {}, mappingContext);
    const attempt = ne.attempts + 1;
    await this.db
      .updateTable("node_execution")
      .set({ status: "running", input_json: json(input), attempts: attempt, started_at: ne.started_at ?? now(), error_json: null })
      .where("id", "=", ne.id)
      .execute();
    this.changed(ex.id);
    try {
      const result = await this.invoke(node, input, ex, ne, mappingContext);
      const schemaErrors = validateJson(result.output, node.outputSchema);
      if (schemaErrors.length) throw new Error(schemaErrors.join("; "));
      await this.db
        .updateTable("node_execution")
        .set({
          status: "succeeded",
          output_json: json(result.output),
          logs_json: json(result.logs ?? []),
          external_json: json(result.external ?? {}),
          finished_at: now(),
        })
        .where("id", "=", ne.id)
        .execute();
      await this.scheduleReady(ex.id);
    } catch (e) {
      const retry = attempt < ne.max_attempts;
      await this.db
        .updateTable("node_execution")
        .set({ status: retry ? "queued" : "failed", error_json: json(error(e)), finished_at: retry ? null : now() })
        .where("id", "=", ne.id)
        .execute();
      if (retry)
        await this.queue.enqueue(
          "twoloop.node.execute",
          { nodeExecutionId: ne.id },
          { dedupeKey: `node:${ne.id}:${attempt + 1}`, runAt: new Date(Date.now() + (node.retry?.backoffMs ?? 1000)), maxAttempts: 1 },
        );
      else await this.scheduleReady(ex.id);
    }
    this.changed(ex.id);
  }

  private async invoke(
    node: WorkflowNode,
    input: any,
    ex: ExecutionRow,
    ne: NodeExecutionRow,
    mappingContext: any,
  ): Promise<{ output: unknown; logs?: unknown[]; external?: Record<string, unknown> }> {
    const ctx = { workspaceId: ex.workspace_id, spaceId: ex.space_id };
    if (node.type === "output") return { output: input };
    if (node.type === "connector") {
      const params = resolveMapping(node.config.params ?? {}, mappingContext);
      const res = await this.integrations.call(
        "toolkit",
        `/api/tools/${encodeURIComponent(node.config.instanceId)}.${encodeURIComponent(node.config.command)}/invoke`,
        ctx,
        { method: "POST", body: { params }, timeoutMs: node.timeoutMs ?? 60_000 },
      );
      if (res.status >= 400) throw new Error(res.body?.error ?? `Toolkit answered ${res.status}`);
      return { output: res.body?.output, external: { instanceId: node.config.instanceId, command: node.config.command } };
    }
    if (node.type === "script") return this.runScript(node, input, ex, ctx);
    if (node.type === "agent") {
      const prompt = resolveMapping(node.config.prompt, mappingContext);
      const agent = await this.integrations.call("artisan", `/api/agents/${encodeURIComponent(node.config.agentId)}`, ctx);
      if (agent.status >= 400) throw new Error(agent.body?.error ?? "Agent not found");
      const created = await this.integrations.call("artisan", "/api/headless-runs", ctx, {
        method: "POST",
        body: {
          agentId: node.config.agentId,
          spaceId: ex.space_id,
          type: "twoloop",
          prompt,
          input,
          outputSchema: node.outputSchema,
          tools: Array.isArray(node.config.tools) ? node.config.tools : undefined,
          metadata: { executionId: ex.id, nodeExecutionId: ne.id },
        },
        timeoutMs: 60_000,
      });
      if (created.status >= 400) throw new Error(created.body?.error ?? `Artisan answered ${created.status}`);
      const runId = created.body.id;
      const deadline = Date.now() + (node.timeoutMs ?? 15 * 60_000);
      while (Date.now() < deadline) {
        const current = await this.integrations.call("artisan", `/api/headless-runs/${encodeURIComponent(runId)}`, ctx, { timeoutMs: 30_000 });
        if (current.status >= 400) throw new Error(current.body?.error ?? `Artisan answered ${current.status}`);
        if (["succeeded", "failed", "cancelled"].includes(current.body.status)) {
          if (current.body.status !== "succeeded") throw new Error(current.body.error?.message ?? `Agent ${current.body.status}`);
          return { output: current.body.output, external: { runId, sessionId: current.body.sessionId, usage: current.body.usage } };
        }
        if ((await this.execution(ex.id))?.status === "cancelled") {
          await this.integrations.call("artisan", `/api/headless-runs/${encodeURIComponent(runId)}/cancel`, ctx, { method: "POST", body: {} });
          throw new Error("Execution cancelled");
        }
        await new Promise((r) => setTimeout(r, 1500));
      }
      throw new Error("Agent run timed out");
    }
    if (node.type === "subworkflow") {
      const childWorkflow = await this.db
        .selectFrom("workflow")
        .selectAll()
        .where("id", "=", node.config.workflowId)
        .where("workspace_id", "=", ex.workspace_id)
        .executeTakeFirst();
      if (!childWorkflow?.published_version) throw new Error("Subworkflow is missing or unpublished");
      const version = await this.db
        .selectFrom("workflow_version")
        .selectAll()
        .where("workflow_id", "=", childWorkflow.id)
        .where("version", "=", node.config.version ?? childWorkflow.published_version)
        .executeTakeFirst();
      if (!version) throw new Error("Subworkflow version not found");
      const childInput = resolveMapping(node.config.input ?? input, mappingContext);
      const child = await this.createExecution(
        childWorkflow,
        parse(version.definition_json),
        { type: "subworkflow", parentExecutionId: ex.id, parentNodeExecutionId: ne.id },
        childInput,
        { version: version.version, parentExecutionId: ex.id, parentNodeExecutionId: ne.id },
      );
      const deadline = Date.now() + (node.timeoutMs ?? 15 * 60_000);
      while (Date.now() < deadline) {
        const current = await this.execution(child.id);
        if (["succeeded", "failed", "cancelled"].includes(current!.status)) {
          if (current!.status !== "succeeded") throw new Error(parse(current!.error_json)?.message ?? `Subworkflow ${current!.status}`);
          return { output: parse(current!.output_json), external: { executionId: child.id } };
        }
        await new Promise((r) => setTimeout(r, 500));
      }
      throw new Error("Subworkflow timed out");
    }
    throw new Error(`Unsupported node type ${node.type}`);
  }

  private async runScript(node: WorkflowNode, input: unknown, ex: ExecutionRow, ctx: ExecutionContext) {
    const identifier = `twoloop-${createHash("sha256").update(ex.id).digest("hex").slice(0, 20)}`;
    const boot = await this.integrations.call("dispatch", "/api/microvms/boot", ctx, {
      method: "POST",
      body: { identifier, memMb: 512, vcpu: 1 },
      timeoutMs: 120_000,
    });
    if (boot.status >= 400) throw new Error(boot.body?.error ?? `Dispatch boot answered ${boot.status}`);
    const runnerId = boot.body.runnerName ?? boot.body.runnerId;
    const payload = Buffer.from(json({ input, trigger: parse(ex.trigger_json), context: { executionId: ex.id, nodeId: node.id } })).toString("base64");
    const code = Buffer.from(node.config.code).toString("base64");
    const command = `node -e 'const fs=require("fs");const p=JSON.parse(Buffer.from(process.argv[1],"base64").toString());const code=Buffer.from(process.argv[2],"base64").toString();Promise.resolve().then(async()=>{const fn=new Function("input","trigger","context",code+"\\nreturn typeof main===\\\"function\\\"?main(input,{trigger,context}):input;");return await fn(p.input,p.trigger,p.context)}).then(v=>process.stdout.write(JSON.stringify({output:v===undefined?null:v}))).catch(e=>{console.error(e.stack||e);process.exit(1)})' '${payload}' '${code}'`;
    const res = await this.integrations.call("dispatch", "/api/microvms/exec", ctx, {
      method: "POST",
      body: { runnerId, identifier, command, cwd: "/app", timeoutMs: Math.min(node.timeoutMs ?? 60_000, 600_000) },
      timeoutMs: (node.timeoutMs ?? 60_000) + 30_000,
    });
    await this.integrations
      .call("dispatch", `/api/microvms/${encodeURIComponent(identifier)}/shutdown`, ctx, { method: "POST", body: {}, timeoutMs: 30_000 })
      .catch(() => undefined);
    if (res.status >= 400) throw new Error(res.body?.error ?? `Dispatch exec answered ${res.status}`);
    const logs = [
      { stream: "stdout", text: res.body.stdout },
      { stream: "stderr", text: res.body.stderr },
    ];
    if (res.body.exitCode !== 0) throw new Error(res.body.stderr || `Script exited ${res.body.exitCode}`);
    try {
      return { output: JSON.parse(res.body.stdout).output, logs, external: { microvm: identifier, exitCode: res.body.exitCode } };
    } catch {
      throw new Error("Script did not produce a JSON result");
    }
  }

  async scheduleReady(executionId: string) {
    const ex = await this.execution(executionId);
    if (!ex || ["cancelled", "succeeded", "failed"].includes(ex.status)) return;
    const def = parse(ex.definition_json) as WorkflowDefinition,
      nodes = await this.nodes(executionId);
    for (const node of def.nodes) {
      const row = nodes.find((n) => n.node_id === node.id)!;
      if (row.status !== "blocked") continue;
      const incoming = def.edges.filter((e) => e.target === node.id).map((e) => nodes.find((n) => n.node_id === e.source)!);
      if (incoming.some((n) => n.status === "failed" || n.status === "skipped" || n.status === "cancelled")) {
        await this.db.updateTable("node_execution").set({ status: "skipped", finished_at: now() }).where("id", "=", row.id).execute();
      } else if (incoming.every((n) => n.status === "succeeded")) {
        await this.db.updateTable("node_execution").set({ status: "queued" }).where("id", "=", row.id).execute();
        await this.queue.enqueue(
          "twoloop.node.execute",
          { nodeExecutionId: row.id },
          { dedupeKey: `node:${row.id}:1`, maxAttempts: 1, leaseMs: Math.max(60_000, node.timeoutMs ?? 60_000) },
        );
      }
    }
    const fresh = await this.nodes(executionId);
    if (fresh.some((n) => ["queued", "running", "waiting", "pending"].includes(n.status))) {
      this.changed(executionId);
      return;
    }
    const failed = fresh.find((n) => n.status === "failed");
    const outputNode = topologicalNodes(def)
      .reverse()
      .map((n) => fresh.find((x) => x.node_id === n.id)!)
      .find((n) => n.type === "output" && n.status === "succeeded");
    const terminal = topologicalNodes(def)
      .reverse()
      .map((n) => fresh.find((x) => x.node_id === n.id)!)
      .find((n) => n.status === "succeeded" && !def.edges.some((e) => e.source === n.node_id));
    const output = outputNode ?? terminal;
    await this.db
      .updateTable("execution")
      .set({
        status: failed ? "failed" : "succeeded",
        output_json: failed ? null : (output?.output_json ?? "null"),
        error_json: failed?.error_json ?? null,
        finished_at: now(),
      })
      .where("id", "=", executionId)
      .execute();
    this.changed(executionId);
  }

  async cancel(id: string) {
    const ex = await this.execution(id);
    if (!ex) return;
    await this.db
      .updateTable("execution")
      .set({ status: "cancelled", finished_at: now(), error_json: json({ message: "Cancelled by user" }) })
      .where("id", "=", id)
      .execute();
    await this.db
      .updateTable("node_execution")
      .set({ status: "cancelled", finished_at: now() })
      .where("execution_id", "=", id)
      .where("status", "in", ["pending", "blocked", "queued", "waiting"])
      .execute();
    this.changed(id);
  }

  execution(id: string) {
    return this.db.selectFrom("execution").selectAll().where("id", "=", id).executeTakeFirst();
  }
  nodes(id: string) {
    return this.db.selectFrom("node_execution").selectAll().where("execution_id", "=", id).orderBy("created_at").execute();
  }
}
