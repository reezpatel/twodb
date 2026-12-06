import type { Kysely } from "@twodb/core-data/db";
import { newId } from "./db/repository.js";
import type { ArtisanDb, HeadlessRunRow } from "./db/schema.js";
import { abortSession, runAgentLoop, type RunDeps } from "./ws/agent-loop.js";

const now = () => new Date().toISOString();
function parseOutput(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {}
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fence) return JSON.parse(fence[1]!);
  const start = trimmed.search(/[[{]/);
  if (start < 0) throw new Error("Agent did not return JSON");
  const end = Math.max(trimmed.lastIndexOf("}"), trimmed.lastIndexOf("]"));
  return JSON.parse(trimmed.slice(start, end + 1));
}
function validate(value: any, schema: any, path = "output"): void {
  if (!schema) return;
  const actual = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  if (schema.type && schema.type !== actual && !(schema.type === "integer" && actual === "number" && Number.isInteger(value)))
    throw new Error(`${path} must be ${schema.type}`);
  if (schema.type === "object") for (const key of schema.required ?? []) if (!(key in value)) throw new Error(`${path}.${key} is required`);
  if (schema.properties) for (const [key, child] of Object.entries(schema.properties)) if (key in value) validate(value[key], child, `${path}.${key}`);
}

export function createHeadlessRuns(db: Kysely<ArtisanDb>, depsFor: (workspaceId: string) => RunDeps) {
  const active = new Set<string>();
  async function run(id: string) {
    const row = await db.selectFrom("headless_run").selectAll().where("id", "=", id).executeTakeFirst();
    if (!row || row.status !== "queued") return;
    const session = await db.selectFrom("session").selectAll().where("id", "=", row.session_id).executeTakeFirst();
    if (!session) return;
    const agent = await db.selectFrom("agent").selectAll().where("id", "=", session.agent_id!).executeTakeFirst();
    if (!agent) return;
    const meta = JSON.parse(row.metadata_json);
    active.add(id);
    const runAgent = Array.isArray(meta.tools) ? { ...agent, tools_json: JSON.stringify(meta.tools) } : agent;
    await db.updateTable("headless_run").set({ status: "running", updated_at: now() }).where("id", "=", id).execute();
    let final = "",
      result: { set: boolean; value?: unknown } = { set: false };
    try {
      await runAgentLoop({
        deps: depsFor(row.workspace_id),
        session,
        agent: runAgent,
        model: session.model,
        apiKey: "",
        userMessage: meta.message,
        emitOverride: (frame) => {
          if (frame.type === "message_done") {
            /* content is read from transcript below */
          }
        },
        collab: {
          extraTools: [
            {
              name: "get_result",
              description: "Finish this workflow step and return its structured result. You MUST call this exactly once when the task is complete.",
              parameters: { type: "object", properties: { result: meta.outputSchema ?? { description: "The final JSON result" } }, required: ["result"] },
              execute: async (args) => {
                validate(args.result, meta.outputSchema);
                result = { set: true, value: args.result };
                return "Result accepted; workflow step finished.";
              },
            },
          ],
          systemExtra: `You are running as a TwoLoop workflow step. Complete the task, then call get_result with the final result${meta.outputSchema ? ` matching this JSON schema: ${JSON.stringify(meta.outputSchema)}` : ""}. Do not ask questions. Do not finish with plain text instead of get_result.`,
          shouldStop: () => result.set,
          onIdle: () => "You have not returned a workflow result. Call get_result now with { result: ... }.",
        },
      });
      const output = result.set ? result.value : parseOutput(final);
      validate(output, meta.outputSchema);
      await db
        .updateTable("headless_run")
        .set({ status: "succeeded", output_json: JSON.stringify(output), updated_at: now() })
        .where("id", "=", id)
        .execute();
    } catch (e) {
      const current = await db.selectFrom("headless_run").select("status").where("id", "=", id).executeTakeFirst();
      if (current?.status !== "cancelled")
        await db
          .updateTable("headless_run")
          .set({ status: "failed", error_json: JSON.stringify({ message: (e as Error).message }), updated_at: now() })
          .where("id", "=", id)
          .execute();
    } finally {
      active.delete(id);
    }
  }
  return {
    async create(input: {
      workspaceId: string;
      spaceId: string;
      agentId: string;
      prompt: string;
      input: unknown;
      outputSchema?: unknown;
      tools?: string[];
      metadata?: unknown;
    }) {
      const agent = await db.selectFrom("agent").selectAll().where("workspace_id", "=", input.workspaceId).where("id", "=", input.agentId).executeTakeFirst();
      if (!agent) throw Object.assign(new Error("agent not found"), { status: 404 });
      if (!agent.runner || !agent.directory || !agent.model)
        throw Object.assign(new Error("agent must have a runner, directory and model configured"), { status: 400 });
      const session = await depsFor(input.workspaceId).repo.createSession({
        workspaceId: input.workspaceId,
        spaceId: input.spaceId,
        type: "twoloop",
        title: `TwoLoop ${agent.name}`,
        runner: agent.runner,
        directory: agent.directory,
        model: agent.model,
        interactive: false,
        agentId: agent.id,
      });
      const id = newId(),
        timestamp = now();
      const message = `${input.prompt}\n\nWorkflow input (JSON):\n${JSON.stringify(input.input ?? null, null, 2)}`;
      await db
        .insertInto("headless_run")
        .values({
          id,
          workspace_id: input.workspaceId,
          session_id: session.id,
          status: "queued",
          output_json: null,
          error_json: null,
          metadata_json: JSON.stringify({ message, outputSchema: input.outputSchema, tools: input.tools, metadata: input.metadata }),
          created_at: timestamp,
          updated_at: timestamp,
        })
        .execute();
      void run(id);
      return this.get(input.workspaceId, id);
    },
    async get(workspaceId: string, id: string) {
      const row = await db.selectFrom("headless_run").selectAll().where("workspace_id", "=", workspaceId).where("id", "=", id).executeTakeFirst();
      if (!row) return null;
      const usage = await db.selectFrom("session_usage").selectAll().where("session_id", "=", row.session_id).executeTakeFirst();
      return {
        id: row.id,
        status: row.status,
        sessionId: row.session_id,
        output: row.output_json ? JSON.parse(row.output_json) : undefined,
        error: row.error_json ? JSON.parse(row.error_json) : undefined,
        usage: usage
          ? {
              inputTokens: usage.input_tokens,
              outputTokens: usage.output_tokens,
              cachedTokens: usage.cached_tokens,
              calls: usage.calls,
              costUsd: usage.cost_usd,
            }
          : undefined,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    },
    async cancel(workspaceId: string, id: string) {
      const row = await db.selectFrom("headless_run").selectAll().where("workspace_id", "=", workspaceId).where("id", "=", id).executeTakeFirst();
      if (!row) return false;
      abortSession(row.session_id);
      await db
        .updateTable("headless_run")
        .set({ status: "cancelled", error_json: JSON.stringify({ message: "Cancelled" }), updated_at: now() })
        .where("id", "=", id)
        .execute();
      return true;
    },
    async recover() {
      const rows = await db.selectFrom("headless_run").selectAll().where("status", "in", ["queued", "running"]).execute();
      for (const row of rows) {
        if (row.status === "running") await db.updateTable("headless_run").set({ status: "queued", updated_at: now() }).where("id", "=", row.id).execute();
        void run(row.id);
      }
    },
  };
}
