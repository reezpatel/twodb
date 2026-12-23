import type { ToolSpec } from "../agent-loop.js";
import { parseJson } from "../../repository.js";
import { executeSubagentTool, executeSpawnSubagent, executeWaitSubagent, executeCheckSubagentStatus } from "./execute.js";

/**
 * Subagent tools — list/invoke/spawn/wait/check. Invoke takes either an existing
 * agent (agent_id) or an ad-hoc spec (prompt only — same model/tools/directory).
 *
 * Two modes:
 *  - invoke_subagent: blocking — runs one subagent and returns its summary.
 *  - spawn_subagent + wait_subagent: spawn returns immediately (children run in
 *    the background), so several spawn calls in one turn run subagents in
 *    parallel; wait_subagent blocks until they finish and returns the summaries
 *    (all at once when called with no sessionId).
 */

const SUBAGENT_TARGET_PARAMS = {
  type: "object",
  properties: {
    agent_id: { type: "string", description: "existing agent id (or name) from list_subagents" },
    prompt: { type: "string", description: "the complete task for the subagent" },
  },
  required: ["prompt"],
} as const;

export function subagentTools(): ToolSpec[] {
  return [
    {
      name: "list_subagents",
      description: "Lists available subagents: agent_id, type, description, tools. Use before spawn_subagent / invoke_subagent.",
      parameters: { type: "object", properties: {} },
      async execute(_args, ctx) {
        const agents = await ctx.repo.listAgents(ctx.session.workspace_id, ctx.session.space_id);
        const callerType = ctx.agent.type === "directory" ? "main" : ctx.agent.type;
        const invokable = invokableTypesFor(callerType);
        const matching = agents.filter((a) => {
          if (a.type === "directory") return false;
          if (!invokable.includes(a.type)) return false;
          const tags = parseJson<string[]>(a.tags_json, ["default"]);
          const myTags = parseJson<string[]>(ctx.agent.tags_json, ["default"]);
          return tags.includes("default") || tags.some((t) => myTags.includes(t));
        });
        if (!matching.length) return "no subagents available";
        // Include the ULID so invoke/spawn can resolve it directly (name works too).
        return matching.map((a) => `- agent_id: ${a.id} · name: ${a.name} (${a.type}): ${a.description || "(no description)"}`).join("\n");
      },
    },
    {
      name: "spawn_subagent",
      description:
        "Starts a subagent in the background and returns immediately with its sessionId — does NOT wait for it to finish. " +
        "Either agent_id (a configured agent from list_subagents) or prompt-only for an ad-hoc subagent with your model and tools. " +
        "Call spawn_subagent several times in one turn to run subagents in parallel (each starts immediately in the background), " +
        "then collect each result with wait_subagent. Prefer this over invoke_subagent whenever you have more than one independent task.",
      parameters: SUBAGENT_TARGET_PARAMS,
      async execute(args, ctx) {
        return executeSpawnSubagent(args, ctx);
      },
    },
    {
      name: "wait_subagent",
      description:
        "Blocks until spawned subagents finish and returns their final summaries. " +
        "Call it with NO arguments to wait for every subagent you spawned this turn and get all summaries at once (the usual way to collect parallel results), " +
        "or pass a sessionId to wait for just one. After this returns, the subagent summaries are in your context.",
      parameters: {
        type: "object",
        properties: { sessionId: { type: "string", description: "sessionId returned by spawn_subagent; omit to wait for all spawned subagents" } },
      },
      async execute(args, ctx) {
        return executeWaitSubagent(args, ctx);
      },
    },
    {
      name: "invoke_subagent",
      description:
        "Invokes a subagent with a full task description (it sees only your prompt, not the conversation) and BLOCKS until it finishes, " +
        "returning the final summary. Either agent_id (a configured agent from list_subagents) or prompt-only for an ad-hoc subagent " +
        "with your model and tools. For more than one independent task, use spawn_subagent + wait_subagent to run them in parallel instead.",
      parameters: SUBAGENT_TARGET_PARAMS,
      async execute(args, ctx) {
        return executeSubagentTool(args, ctx);
      },
    },
    {
      name: "check_subagent_status",
      description: "Checks a previously spawned subagent's state (running/finished + last message) without blocking.",
      parameters: { type: "object", properties: { sessionId: { type: "string" } }, required: ["sessionId"] },
      async execute(args, ctx) {
        return executeCheckSubagentStatus(args, ctx);
      },
    },
  ];
}

/** Caller type → allowed target types (directory agents act as "main"). */
const INVOKABLE_BY: Record<string, string[]> = {
  main: ["sub_agent", "persona", "collaborator"],
  sub_agent: ["sub_agent"],
  persona: ["sub_agent", "persona"],
  collaborator: ["sub_agent", "persona", "collaborator"],
  zia: ["sub_agent", "persona", "collaborator"],
};

export function invokableTypesFor(callerType: string): string[] {
  return INVOKABLE_BY[callerType] ?? ["sub_agent"];
}

export function canInvoke(callerType: string, targetType: string): boolean {
  return invokableTypesFor(callerType).includes(targetType);
}
