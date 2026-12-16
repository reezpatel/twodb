import { Effect, Schema } from "effect";
import { CurrentInvocation, PluginDatabase } from "@twodb/plugin-sdk/server";
import { decode, fail, notFound, requireSpace, safe, scope } from "./errors.js";
import * as D from "./domain.js";
import * as repo from "./repository.js";
import { getEngine } from "./engine.js";
import { validateDefinition } from "./definition.js";
import * as clients from "./clients.js";

const json = (v: unknown) => JSON.stringify(v ?? null);
const parse = (v: string | null) => (v ? JSON.parse(v) : null);

/** A folder reference must exist, be visible to the actor and live in the target Space. */
const requireFolder = (sql: repo.Db, folderId: string | null | undefined, spaceId: string) =>
  Effect.gen(function* () {
    if (!folderId) return;
    const sc = yield* scope;
    const folder = yield* repo.folders.get(sql, sc, folderId);
    if (!folder || folder.space_id !== spaceId) return yield* fail("invalid_folder", "Folder not found in this Space");
  });

/** Run a bridge call; any failure surfaces as a retryable `kinetic_failed` with the downstream message. */
const bridged = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: (error) => fail("kinetic_failed", error instanceof Error ? error.message : String(error), true) });

export const handlers = {
  // --- folders ---

  "folders.list": () =>
    safe(
      Effect.gen(function* () {
        const sql = yield* PluginDatabase;
        return yield* repo.folders.list(sql, yield* scope);
      }),
    ),

  "folders.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.FolderCreateInput, input);
        yield* requireSpace(body.spaceId);
        const sql = yield* PluginDatabase;
        yield* requireFolder(sql, body.parentId, body.spaceId);
        return yield* repo.folders.create(sql, yield* scope, { name: body.name.trim(), spaceId: body.spaceId, parentId: body.parentId });
      }),
    ),

  "folders.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.FolderUpdateInput, input);
        const sc = yield* scope;
        const sql = yield* PluginDatabase;
        const current = yield* repo.folders.get(sql, sc, body.id);
        if (!current) return yield* notFound();
        if (body.parentId) {
          yield* requireFolder(sql, body.parentId, current.space_id);
          // Refuse to move a folder into itself or one of its descendants.
          const all = yield* repo.folders.list(sql, sc);
          const byId = new Map(all.map((f) => [f.id, f]));
          for (let cursor: string | null = body.parentId; cursor; cursor = byId.get(cursor)?.parentId ?? null)
            if (cursor === body.id) return yield* fail("invalid_folder", "A folder cannot be moved into itself");
        }
        const updated = yield* repo.folders.update(sql, sc, body.id, { name: body.name?.trim(), parentId: body.parentId });
        if (!updated) return yield* notFound();
        return updated;
      }),
    ),

  "folders.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.IdInput, input);
        const sql = yield* PluginDatabase;
        const deleted = yield* repo.folders.delete(sql, yield* scope, body.id);
        if (!deleted) return yield* notFound();
        return { ok: true };
      }),
    ),

  // --- workflows ---

  "workflows.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        yield* decode(D.ExecutionsListInput, input ?? {});
        const sql = yield* PluginDatabase;
        return yield* repo.workflows.list(sql, yield* scope);
      }),
    ),

  "workflows.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.IdInput, input);
        const sql = yield* PluginDatabase;
        const workflow = yield* repo.workflows.get(sql, yield* scope, body.id);
        if (!workflow) return yield* notFound();
        return workflow;
      }),
    ),

  "workflows.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.WorkflowCreateInput, input);
        yield* requireSpace(body.spaceId);
        const errors = validateDefinition(body.definition as D.WorkflowDefinition);
        if (errors.length) return yield* fail("invalid_definition", errors.join("; "));
        const sql = yield* PluginDatabase;
        yield* requireFolder(sql, body.folderId, body.spaceId);
        return yield* repo.workflows.create(sql, yield* scope, {
          name: body.name.trim(),
          description: body.description,
          spaceId: body.spaceId,
          folderId: body.folderId,
          enabled: body.enabled,
          definition: body.definition as D.WorkflowDefinition,
          inputSchema: body.inputSchema,
          outputSchema: body.outputSchema,
        });
      }),
    ),

  "workflows.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.WorkflowUpdateInput, input);
        const sc = yield* scope;
        if (body.spaceId) yield* requireSpace(body.spaceId);
        if (body.definition) {
          const errors = validateDefinition(body.definition as D.WorkflowDefinition);
          if (errors.length) return yield* fail("invalid_definition", errors.join("; "));
        }
        const sql = yield* PluginDatabase;
        if (body.folderId) {
          const existing = yield* repo.workflows.get(sql, sc, body.id);
          if (!existing) return yield* notFound();
          yield* requireFolder(sql, body.folderId, body.spaceId ?? existing.spaceId);
        }
        const updated = yield* repo.workflows.update(sql, sc, body.id, {
          name: body.name?.trim(),
          description: body.description,
          spaceId: body.spaceId,
          folderId: body.folderId,
          enabled: body.enabled,
          definition: body.definition as D.WorkflowDefinition | undefined,
          inputSchema: body.inputSchema,
          outputSchema: body.outputSchema,
        });
        if (!updated) return yield* notFound();
        return updated;
      }),
    ),

  "workflows.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.IdInput, input);
        const sql = yield* PluginDatabase;
        const deleted = yield* repo.workflows.delete(sql, yield* scope, body.id);
        if (!deleted) return yield* notFound();
        return { ok: true };
      }),
    ),

  "workflows.validate": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.IdInput, input);
        const sql = yield* PluginDatabase;
        const workflow = yield* repo.workflows.get(sql, yield* scope, body.id);
        if (!workflow) return yield* notFound();
        const errors = validateDefinition(workflow.definition);
        return { valid: !errors.length, errors };
      }),
    ),

  "workflows.publish": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.IdInput, input);
        const sc = yield* scope;
        const sql = yield* PluginDatabase;
        const workflow = yield* repo.workflows.get(sql, sc, body.id);
        if (!workflow) return yield* notFound();
        const errors = validateDefinition(workflow.definition);
        if (errors.length) return yield* fail("invalid_definition", errors.join("; "));
        for (const n of workflow.definition.nodes.filter((n) => n.type === "subworkflow")) {
          const child = yield* repo.workflows.row(sql, sc.workspaceId, n.config.workflowId);
          if (!child?.published_version) return yield* fail("invalid_definition", `${n.name}: subworkflow must be published first`);
          if (child.id === workflow.id) return yield* fail("invalid_definition", "Recursive subworkflow");
        }
        return yield* repo.workflows.publish(sql, sc, body.id);
      }),
    ),

  "workflows.run": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.WorkflowRunInput, input);
        const sc = yield* scope;
        const sql = yield* PluginDatabase;
        const w = yield* repo.workflows.row(sql, sc.workspaceId, body.id);
        if (!w) return yield* notFound();
        const version = body.version ?? w.draft_version;
        const def = yield* repo.versionOf(sql, w, version);
        if (!def) return yield* fail("version_not_found", `version ${version} not found`);
        const execution = yield* Effect.tryPromise({
          try: () => getEngine().executor.createExecution(w, def, { type: "manual", startedBy: sc.workspaceId }, body.input ?? null, { version }),
          catch: (error) => fail("kinetic_failed", error instanceof Error ? error.message : String(error), true),
        });
        return repo.executionOut(execution);
      }),
    ),

  // --- executions ---

  "executions.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.ExecutionsListInput, input ?? {});
        const sql = yield* PluginDatabase;
        return yield* repo.executions.list(sql, yield* scope, { workflowId: body.workflowId, status: body.status, limit: body.limit });
      }),
    ),

  "executions.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.IdInput, input);
        const sc = yield* scope;
        const detail = yield* Effect.tryPromise({
          try: () => getEngine().executor.detail(sc.workspaceId, body.id),
          catch: (error) => fail("kinetic_failed", error instanceof Error ? error.message : String(error), true),
        });
        if (!detail) return yield* notFound();
        return detail;
      }),
    ),

  "executions.cancel": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.IdInput, input);
        const sc = yield* scope;
        const cancelled = yield* Effect.tryPromise({
          try: () => getEngine().executor.cancel(sc.workspaceId, body.id),
          catch: (error) => fail("kinetic_failed", error instanceof Error ? error.message : String(error), true),
        });
        if (!cancelled) return yield* notFound();
        return { ok: true };
      }),
    ),

  "executions.retry": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.IdInput, input);
        const sc = yield* scope;
        const sql = yield* PluginDatabase;
        const ex = yield* repo.executions.row(sql, sc.workspaceId, body.id);
        if (!ex) return yield* notFound();
        const w = yield* repo.workflows.row(sql, sc.workspaceId, ex.workflow_id);
        if (!w) return yield* fail("workflow_not_found", "workflow not found");
        const created = yield* Effect.tryPromise({
          try: () =>
            getEngine().executor.createExecution(
              w,
              parse(ex.definition_json),
              { ...parse(ex.trigger_json), type: "retry", retryOf: ex.id },
              parse(ex.input_json),
              { version: ex.version },
            ),
          catch: (error) => fail("kinetic_failed", error instanceof Error ? error.message : String(error), true),
        });
        return repo.executionOut(created);
      }),
    ),

  // --- automation agents (decode agents of type "automation", managed from the Agent node dialog) ---

  "agents.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.IdInput, input);
        const invocation = yield* CurrentInvocation;
        return yield* bridged(() => clients.decodeAgents.get(invocation, body.id));
      }),
    ),

  "agents.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.AgentCreateInput, input);
        for (const id of body.spaceIds ?? []) yield* requireSpace(id);
        const invocation = yield* CurrentInvocation;
        return yield* bridged(() => clients.decodeAgents.create(invocation, { name: body.name.trim(), description: body.description, spaceIds: body.spaceIds ? [...body.spaceIds] : undefined }));
      }),
    ),

  "agents.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { id, ...patch } = yield* decode(D.AgentUpdateInput, input);
        for (const spaceId of patch.spaceIds ?? []) yield* requireSpace(spaceId);
        const invocation = yield* CurrentInvocation;
        // Only automation agents are editable from Kinetic; everything else belongs to Decode.
        const current = yield* bridged(() => clients.decodeAgents.get(invocation, id));
        if (current.type !== clients.AUTOMATION_TYPE) return yield* fail("agent_not_editable", "Only automation agents can be edited from Kinetic");
        return yield* bridged(() => clients.decodeAgents.update(invocation, id, patch));
      }),
    ),

  "agents.catalog": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        yield* decode(D.ExecutionsListInput, input ?? {});
        const invocation = yield* CurrentInvocation;
        const [models, tools, runners] = yield* bridged(() =>
          Promise.all([
            clients.decodeAgents.models(invocation).catch(() => []),
            clients.decodeAgents.tools(invocation).catch(() => []),
            clients.decodeAgents.runners(invocation).catch(() => []),
          ]),
        );
        return { models, tools, runners };
      }),
    ),

  "agents.fs.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.RunnerFsInput, input);
        const invocation = yield* CurrentInvocation;
        return yield* bridged(() => clients.decodeAgents.fsList(invocation, body.runner, body.path));
      }),
    ),

  "agents.fs.mkdir": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.RunnerFsInput, input);
        const invocation = yield* CurrentInvocation;
        return yield* bridged(() => clients.decodeAgents.fsMkdir(invocation, body.runner, body.path));
      }),
    ),

  "agents.access.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.AgentAccessInput.pipe(Schema.pick("agentId")), input);
        const invocation = yield* CurrentInvocation;
        return yield* bridged(() => clients.agentAccess(invocation, body.agentId));
      }),
    ),

  "agents.access.set": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(D.AgentAccessInput, input);
        const invocation = yield* CurrentInvocation;
        const agent = yield* bridged(() => clients.decodeAgents.get(invocation, body.agentId));
        if (agent.type !== clients.AUTOMATION_TYPE) return yield* fail("agent_not_editable", "Only automation agents can be edited from Kinetic");
        return yield* bridged(() => clients.setAgentAccess(invocation, body.agentId, { connectors: body.connectors, twodbTools: body.twodbTools }));
      }),
    ),

  // --- editor metadata ---

  "editor.metadata": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        yield* decode(D.ExecutionsListInput, input ?? {});
        const invocation = yield* CurrentInvocation;
        return yield* Effect.tryPromise({
          try: () => clients.editorMetadata(invocation, invocation.actor.spaceFilter.kind === "all" ? null : (invocation.actor.spaceFilter.ids[0] ?? null)),
          catch: (error) => fail("kinetic_failed", error instanceof Error ? error.message : String(error), true),
        });
      }),
    ),

  // --- triggers ---

  "triggers.invoke": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        yield* decode(D.ExecutionsListInput, input ?? {});
        yield* Effect.tryPromise({
          try: () => getEngine().tick(),
          catch: (error) => fail("kinetic_failed", error instanceof Error ? error.message : String(error), true),
        });
        return { ok: true };
      }),
    ),
};
