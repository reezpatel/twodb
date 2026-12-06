import { Effect } from "effect";
import { CurrentInvocation, PluginDatabase } from "@twodb/plugin-sdk/server";
import { decode, fail, notFound, requireSpace, safe, scope } from "./errors.js";
import * as D from "./domain.js";
import * as repo from "./repository.js";
import { getEngine } from "./engine.js";
import { validateDefinition } from "./definition.js";
import * as clients from "./clients.js";

const json = (v: unknown) => JSON.stringify(v ?? null);
const parse = (v: string | null) => (v ? JSON.parse(v) : null);

export const handlers = {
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
        return yield* repo.workflows.create(sql, yield* scope, {
          name: body.name.trim(),
          description: body.description,
          spaceId: body.spaceId,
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
        const updated = yield* repo.workflows.update(sql, sc, body.id, {
          name: body.name?.trim(),
          description: body.description,
          spaceId: body.spaceId,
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
