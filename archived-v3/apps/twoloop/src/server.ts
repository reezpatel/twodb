import Fastify, { type FastifyRequest, type FastifyReply } from "fastify";
import { createPgDb, type Kysely } from "@twodb/core-data/db";
import { createAsyncEngine } from "@twodb/core-async/engine";
import { BODY_LIMIT, registerWebapp, webappDist, webappRewriteUrl } from "@twodb/twodb-core/webapp";
import { ulid } from "ulid";
import { applySchema, type TwoLoopDb, type WorkflowRow } from "./db/schema.js";
import { validateDefinition } from "./definition.js";
import { WorkflowExecutor } from "./executor.js";
import { startTriggers } from "./triggers.js";
import type { Integrations, WorkflowDefinition, WorkflowInput } from "./types.js";

const now = () => new Date().toISOString();
const parse = (v: string | null) => (v ? JSON.parse(v) : null);
function context(req: FastifyRequest) {
  const workspaceId = req.headers["x-twodb-workspace-id"],
    kind = req.headers["x-twodb-auth-kind"];
  if (typeof workspaceId !== "string" || !workspaceId || !["session", "apiKey", "service"].includes(String(kind))) return null;
  const spaces = req.headers["x-twodb-space-ids"];
  return { workspaceId, spaceIds: typeof spaces === "string" ? spaces.split(",").filter(Boolean) : [] };
}
function workflowOut(w: WorkflowRow, definition: WorkflowDefinition) {
  return {
    id: w.id,
    spaceId: w.space_id,
    name: w.name,
    description: w.description,
    enabled: Boolean(w.enabled),
    draftVersion: w.draft_version,
    publishedVersion: w.published_version,
    definition,
    inputSchema: parse(w.input_schema_json),
    outputSchema: parse(w.output_schema_json),
    createdAt: w.created_at,
    updatedAt: w.updated_at,
  };
}
function executionOut(e: any) {
  return {
    id: e.id,
    workflowId: e.workflow_id,
    workflowName: e.workflow_name,
    version: e.version,
    status: e.status,
    trigger: parse(e.trigger_json),
    input: parse(e.input_json),
    output: parse(e.output_json),
    error: parse(e.error_json),
    parentExecutionId: e.parent_execution_id,
    parentNodeExecutionId: e.parent_node_execution_id,
    createdAt: e.created_at,
    startedAt: e.started_at,
    finishedAt: e.finished_at,
  };
}
function nodeOut(n: any) {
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
    logs: parse(n.logs_json),
    external: parse(n.external_json),
    attempts: n.attempts,
    createdAt: n.created_at,
    startedAt: n.started_at,
    finishedAt: n.finished_at,
  };
}

export async function buildServer(config: { databaseUrl: string }, platform?: Integrations, injectedDb?: Kysely<TwoLoopDb>) {
  const db = injectedDb ?? createPgDb<TwoLoopDb>({ connectionString: config.databaseUrl, schema: "twoloop" });
  await applySchema(db);
  const asyncEngine = createAsyncEngine({ connectionString: config.databaseUrl, schema: "twoloop" });
  await asyncEngine.init();
  const integrations: Integrations = platform ?? {
    call: async () => {
      throw new Error("TwoDB platform is not connected");
    },
  };
  const executor = new WorkflowExecutor(db, asyncEngine.queue, integrations);
  const worker = asyncEngine.queue.worker(
    ["twoloop.execution.start", "twoloop.node.execute"],
    async (job) => {
      const p = job.payload as any;
      if (job.type === "twoloop.execution.start") await executor.start(p.executionId);
      else await executor.executeNode(p.nodeExecutionId);
    },
    { concurrency: 8, pollIntervalMs: 250 },
  );
  const triggers = startTriggers(db, executor, integrations);
  const app = Fastify({ logger: !injectedDb, rewriteUrl: webappRewriteUrl, bodyLimit: BODY_LIMIT });
  app.addHook("onClose", async () => {
    triggers.stop();
    await worker.stop();
    await asyncEngine.close();
    if (!injectedDb) await db.destroy();
  });
  app.get("/healthz", async () => ({ ok: true, app: "twoloop" }));
  const auth = (req: FastifyRequest, reply: FastifyReply) => {
    const ctx = context(req);
    if (!ctx) {
      void reply.code(401).send({ error: "unauthorized" });
      return null;
    }
    return ctx;
  };
  const getWorkflow = async (id: string, workspaceId: string) =>
    db.selectFrom("workflow").selectAll().where("id", "=", id).where("workspace_id", "=", workspaceId).executeTakeFirst();
  const getVersion = async (w: WorkflowRow, version = w.draft_version) =>
    db.selectFrom("workflow_version").selectAll().where("workflow_id", "=", w.id).where("version", "=", version).executeTakeFirst();
  const fullWorkflow = async (w: WorkflowRow) => workflowOut(w, parse((await getVersion(w))!.definition_json));

  app.get("/workflows", async (req, reply) => {
    const ctx = auth(req, reply);
    if (!ctx) return;
    const rows = await db.selectFrom("workflow").selectAll().where("workspace_id", "=", ctx.workspaceId).orderBy("updated_at", "desc").execute();
    return Promise.all(rows.map(fullWorkflow));
  });
  app.post("/workflows", async (req, reply) => {
    const ctx = auth(req, reply);
    if (!ctx) return;
    const b = req.body as WorkflowInput;
    if (!b.name?.trim() || !b.spaceId || !b.definition) return reply.code(400).send({ error: "name, spaceId and definition are required" });
    if (ctx.spaceIds.length && !ctx.spaceIds.includes(b.spaceId)) return reply.code(403).send({ error: "space_forbidden" });
    const errors = validateDefinition(b.definition);
    if (errors.length) return reply.code(400).send({ error: errors.join("; "), errors });
    const id = ulid(),
      timestamp = now();
    const row: WorkflowRow = {
      id,
      workspace_id: ctx.workspaceId,
      space_id: b.spaceId,
      name: b.name.trim(),
      description: b.description ?? null,
      enabled: b.enabled === false ? 0 : 1,
      draft_version: 1,
      published_version: null,
      input_schema_json: b.inputSchema ? JSON.stringify(b.inputSchema) : null,
      output_schema_json: b.outputSchema ? JSON.stringify(b.outputSchema) : null,
      created_at: timestamp,
      updated_at: timestamp,
    };
    await db.insertInto("workflow").values(row).execute();
    await db
      .insertInto("workflow_version")
      .values({
        id: ulid(),
        workflow_id: id,
        workspace_id: ctx.workspaceId,
        version: 1,
        definition_json: JSON.stringify({ ...b.definition, version: 1 }),
        created_at: timestamp,
      })
      .execute();
    return reply.code(201).send(await fullWorkflow(row));
  });
  app.get("/workflows/:id", async (req, reply) => {
    const ctx = auth(req, reply);
    if (!ctx) return;
    const w = await getWorkflow((req.params as any).id, ctx.workspaceId);
    return w ? fullWorkflow(w) : reply.code(404).send({ error: "not found" });
  });
  app.patch("/workflows/:id", async (req, reply) => {
    const ctx = auth(req, reply);
    if (!ctx) return;
    const w = await getWorkflow((req.params as any).id, ctx.workspaceId);
    if (!w) return reply.code(404).send({ error: "not found" });
    const b = req.body as Partial<WorkflowInput>;
    if (b.definition) {
      const errors = validateDefinition(b.definition);
      if (errors.length) return reply.code(400).send({ error: errors.join("; "), errors });
    }
    const version = b.definition ? w.draft_version + 1 : w.draft_version,
      timestamp = now();
    const updated = {
      ...w,
      name: b.name?.trim() ?? w.name,
      description: b.description === undefined ? w.description : b.description,
      space_id: b.spaceId ?? w.space_id,
      enabled: b.enabled === undefined ? w.enabled : b.enabled ? 1 : 0,
      draft_version: version,
      input_schema_json: b.inputSchema === undefined ? w.input_schema_json : JSON.stringify(b.inputSchema),
      output_schema_json: b.outputSchema === undefined ? w.output_schema_json : JSON.stringify(b.outputSchema),
      updated_at: timestamp,
    };
    await db.updateTable("workflow").set(updated).where("id", "=", w.id).execute();
    if (b.definition)
      await db
        .insertInto("workflow_version")
        .values({
          id: ulid(),
          workflow_id: w.id,
          workspace_id: ctx.workspaceId,
          version,
          definition_json: JSON.stringify({ ...b.definition, version }),
          created_at: timestamp,
        })
        .execute();
    return fullWorkflow(updated);
  });
  app.delete("/workflows/:id", async (req, reply) => {
    const ctx = auth(req, reply);
    if (!ctx) return;
    const w = await getWorkflow((req.params as any).id, ctx.workspaceId);
    if (!w) return reply.code(404).send({ error: "not found" });
    await db.deleteFrom("execution").where("workflow_id", "=", w.id).execute();
    await db.deleteFrom("workflow").where("id", "=", w.id).execute();
    return { ok: true };
  });
  app.post("/workflows/:id/validate", async (req, reply) => {
    const ctx = auth(req, reply);
    if (!ctx) return;
    const w = await getWorkflow((req.params as any).id, ctx.workspaceId);
    if (!w) return reply.code(404).send({ error: "not found" });
    const errors = validateDefinition(parse((await getVersion(w))!.definition_json));
    return { valid: !errors.length, errors };
  });
  app.post("/workflows/:id/publish", async (req, reply) => {
    const ctx = auth(req, reply);
    if (!ctx) return;
    const w = await getWorkflow((req.params as any).id, ctx.workspaceId);
    if (!w) return reply.code(404).send({ error: "not found" });
    const version = await getVersion(w)!,
      def = parse(version!.definition_json) as WorkflowDefinition,
      errors = validateDefinition(def);
    if (errors.length) return reply.code(400).send({ error: errors.join("; "), errors });
    for (const n of def.nodes.filter((n) => n.type === "subworkflow")) {
      const child = await getWorkflow(n.config.workflowId, ctx.workspaceId);
      if (!child?.published_version) return reply.code(400).send({ error: `${n.name}: subworkflow must be published first` });
      if (child.id === w.id) return reply.code(400).send({ error: "Recursive subworkflow" });
    }
    const updated = { ...w, published_version: w.draft_version, updated_at: now() };
    await db.updateTable("workflow").set({ published_version: w.draft_version, updated_at: updated.updated_at }).where("id", "=", w.id).execute();
    return fullWorkflow(updated);
  });
  app.post("/workflows/:id/run", async (req, reply) => {
    const ctx = auth(req, reply);
    if (!ctx) return;
    const w = await getWorkflow((req.params as any).id, ctx.workspaceId);
    if (!w) return reply.code(404).send({ error: "not found" });
    const b = req.body as any,
      version = await getVersion(w, b.version ?? w.draft_version);
    if (!version) return reply.code(404).send({ error: "version not found" });
    const ex = await executor.createExecution(w, parse(version.definition_json), { type: "manual", startedBy: ctx.workspaceId }, b.input ?? null, {
      version: version.version,
    });
    return reply.code(202).send(executionOut(ex));
  });
  app.get("/executions", async (req, reply) => {
    const ctx = auth(req, reply);
    if (!ctx) return;
    const q = req.query as any;
    let query = db.selectFrom("execution").selectAll().where("workspace_id", "=", ctx.workspaceId);
    if (q.workflowId) query = query.where("workflow_id", "=", q.workflowId);
    if (q.status) query = query.where("status", "=", q.status);
    const rows = await query
      .orderBy("created_at", "desc")
      .limit(Math.min(Number(q.limit ?? 100) || 100, 200))
      .execute();
    return rows.map(executionOut);
  });
  const executionDetail = async (id: string, workspaceId: string) => {
    const ex = await db.selectFrom("execution").selectAll().where("id", "=", id).where("workspace_id", "=", workspaceId).executeTakeFirst();
    if (!ex) return null;
    return { ...executionOut(ex), definition: parse(ex.definition_json), nodes: (await executor.nodes(id)).map(nodeOut) };
  };
  app.get("/executions/:id", async (req, reply) => {
    const ctx = auth(req, reply);
    if (!ctx) return;
    const out = await executionDetail((req.params as any).id, ctx.workspaceId);
    return out ?? reply.code(404).send({ error: "not found" });
  });
  app.post("/executions/:id/cancel", async (req, reply) => {
    const ctx = auth(req, reply);
    if (!ctx) return;
    const ex = await executor.execution((req.params as any).id);
    if (!ex || ex.workspace_id !== ctx.workspaceId) return reply.code(404).send({ error: "not found" });
    await executor.cancel(ex.id);
    return { ok: true };
  });
  app.post("/executions/:id/retry", async (req, reply) => {
    const ctx = auth(req, reply);
    if (!ctx) return;
    const ex = await executor.execution((req.params as any).id);
    if (!ex || ex.workspace_id !== ctx.workspaceId) return reply.code(404).send({ error: "not found" });
    const w = await getWorkflow(ex.workflow_id, ctx.workspaceId);
    if (!w) return reply.code(404).send({ error: "workflow not found" });
    const created = await executor.createExecution(
      w,
      parse(ex.definition_json),
      { ...parse(ex.trigger_json), type: "retry", retryOf: ex.id },
      parse(ex.input_json),
      { version: ex.version },
    );
    return reply.code(202).send(executionOut(created));
  });
  app.get("/executions/:id/events", async (req, reply) => {
    const ctx = auth(req, reply);
    if (!ctx) return;
    const id = (req.params as any).id;
    if (!(await executionDetail(id, ctx.workspaceId))) return reply.code(404).send({ error: "not found" });
    reply.raw.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    const send = async () => {
      const data = await executionDetail(id, ctx.workspaceId);
      reply.raw.write(`event: execution\ndata: ${JSON.stringify(data)}\n\n`);
    };
    await send();
    const off = executor.onChange(id, () => void send());
    const beat = setInterval(() => reply.raw.write(": ping\n\n"), 15000);
    req.raw.on("close", () => {
      off();
      clearInterval(beat);
    });
    await new Promise(() => {});
  });
  app.post("/public/hooks/:publicId", async (req, reply) => {
    const publicId = (req.params as any).publicId;
    const workflows = await db.selectFrom("workflow").selectAll().where("enabled", "=", 1).where("published_version", "is not", null).execute();
    for (const w of workflows) {
      const v = await getVersion(w, w.published_version!);
      const def = parse(v!.definition_json);
      const trigger = def.nodes.find((n: any) => n.type === "trigger" && n.config.kind === "webhook" && n.config.publicId === publicId);
      if (!trigger) continue;
      const configured = trigger.config.secret;
      if (configured && req.headers.authorization !== `Bearer ${configured}`) return reply.code(401).send({ error: "invalid webhook authorization" });
      const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !["authorization", "cookie"].includes(k)));
      const ex = await executor.createExecution(
        w,
        def,
        { type: "webhook", method: req.method, body: req.body, query: req.query, headers, receivedAt: now() },
        req.body,
        { version: v!.version, dedupeKey: req.headers["idempotency-key"] ? `webhook:${publicId}:${req.headers["idempotency-key"]}` : undefined },
      );
      return reply.code(202).send({ executionId: ex.id });
    }
    return reply.code(404).send({ error: "webhook not found" });
  });
  app.get("/editor-metadata", async (req, reply) => {
    const ctx = auth(req, reply);
    if (!ctx) return;
    const spaceId = ctx.spaceIds[0] ?? "";
    const [instances, agents, templates, tools] = await Promise.all([
      integrations.call("toolkit", "/api/instances", { workspaceId: ctx.workspaceId, spaceId }),
      integrations.call("artisan", `/api/agents?spaceId=${encodeURIComponent(spaceId)}`, { workspaceId: ctx.workspaceId, spaceId }),
      integrations.call("toolkit", "/api/connector-templates", { workspaceId: ctx.workspaceId, spaceId }),
      integrations.call("artisan", "/api/tools", { workspaceId: ctx.workspaceId, spaceId }),
    ]);
    const templateRows = templates.status < 400 ? templates.body : [];
    const instanceRows =
      instances.status < 400 ? instances.body.map((i: any) => ({ ...i, commands: templateRows.find((t: any) => t.id === i.templateId)?.commands ?? [] })) : [];
    return {
      instances: instanceRows,
      agents: agents.status < 400 ? agents.body : [],
      tools: tools.status < 400 ? tools.body : [],
      errors: [instances.status >= 400 ? instances.body?.error : null, agents.status >= 400 ? agents.body?.error : null].filter(Boolean),
    };
  });
  await registerWebapp(app, { distDir: webappDist(import.meta.dirname) });
  return app;
}
