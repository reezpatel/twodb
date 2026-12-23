import { abortSession, runAgentLoop, type RunDeps } from "./agent-loop.js";
import type { PromiseRepo } from "./repo.js";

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
export function validate(value: any, schema: any, path = "output"): void {
  if (!schema) return;
  const actual = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  if (schema.type && schema.type !== actual && !(schema.type === "integer" && actual === "number" && Number.isInteger(value)))
    throw new Error(`${path} must be ${schema.type}`);
  if (schema.type === "object") for (const key of schema.required ?? []) if (!(key in value)) throw new Error(`${path}.${key} is required`);
  if (schema.properties) for (const [key, child] of Object.entries(schema.properties)) if (key in value) validate(value[key], child, `${path}.${key}`);
}

export class HeadlessError extends Error {
  constructor(
    message: string,
    readonly code: "not_found" | "invalid_input",
  ) {
    super(message);
  }
}

/** Background workflow runs (no browser): each is a promise-driven agent loop; `depsFor` mints a background invocation per call. */
export function createHeadlessRuns(repo: PromiseRepo, depsFor: (workspaceId: string, spaceId?: string) => RunDeps) {
  const active = new Set<string>();

  async function execute(id: string) {
    const row = await repo.getHeadlessRunById(id);
    if (!row || row.status !== "queued") return;
    const session = await repo.getSession(row.workspace_id, row.session_id);
    if (!session) return;
    const agent = await repo.agentForSession(session);
    if (!agent) return;
    const meta = JSON.parse(row.metadata_json);
    active.add(id);
    const runAgent = Array.isArray(meta.tools) ? { ...agent, tools_json: JSON.stringify(meta.tools) } : agent;
    await repo.updateHeadlessRun(id, { status: "running" });
    let final = "";
    const result: { set: boolean; value?: unknown } = { set: false };
    try {
      await runAgentLoop({
        deps: depsFor(row.workspace_id, session.space_id),
        session,
        agent: runAgent,
        model: session.model,
        apiKey: "",
        userMessage: meta.message,
        emitOverride: (frame) => {
          if (frame.type === "delta") final += frame.text;
        },
        hooks: {
          extraTools: [
            {
              name: "get_result",
              description: "Finish this workflow step and return its structured result. You MUST call this exactly once when the task is complete.",
              parameters: { type: "object", properties: { result: meta.outputSchema ?? { description: "The final JSON result" } }, required: ["result"] },
              execute: async (args) => {
                validate(args.result, meta.outputSchema);
                result.set = true;
                result.value = args.result;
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
      await repo.updateHeadlessRun(id, { status: "succeeded", outputJson: JSON.stringify(output) });
    } catch (e) {
      const current = await repo.getHeadlessRunById(id);
      if (current?.status !== "cancelled") await repo.updateHeadlessRun(id, { status: "failed", errorJson: JSON.stringify({ message: (e as Error).message }) });
    } finally {
      active.delete(id);
    }
  }

  async function get(workspaceId: string, id: string) {
    const row = await repo.getHeadlessRun(workspaceId, id);
    if (!row) return null;
    const usage = await repo.getUsage(row.session_id);
    return {
      id: row.id,
      status: row.status,
      sessionId: row.session_id,
      output: row.output_json ? JSON.parse(row.output_json) : undefined,
      error: row.error_json ? JSON.parse(row.error_json) : undefined,
      usage: usage
        ? { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens, cachedTokens: usage.cached_tokens, calls: usage.calls, costUsd: usage.cost_usd }
        : undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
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
      const agent = await repo.getAgent(input.workspaceId, input.agentId);
      if (!agent) throw new HeadlessError("agent not found", "not_found");
      if (!agent.runner || !agent.directory || !agent.model)
        throw new HeadlessError("agent must have a runner, directory and model configured", "invalid_input");
      const session = await repo.createSession({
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
      const message = `${input.prompt}\n\nWorkflow input (JSON):\n${JSON.stringify(input.input ?? null, null, 2)}`;
      const row = await repo.createHeadlessRun({
        workspaceId: input.workspaceId,
        sessionId: session.id,
        metadata: { message, outputSchema: input.outputSchema, tools: input.tools, metadata: input.metadata },
      });
      void execute(row.id);
      return get(input.workspaceId, row.id);
    },
    get,
    async cancel(workspaceId: string, id: string) {
      const row = await repo.cancelHeadlessRun(workspaceId, id);
      if (!row) return false;
      abortSession(row.session_id);
      return true;
    },
    async recover() {
      const rows = await repo.recoverHeadlessRuns();
      for (const row of rows) void execute(row.id);
    },
  };
}
