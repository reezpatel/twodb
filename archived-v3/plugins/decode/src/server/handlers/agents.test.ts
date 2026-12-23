import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import { CurrentInvocation } from "@twodb/plugin-sdk/server";
import type { AgentRow } from "../domain/rows.js";
import { DecodeRepository, type DecodeRepositoryService } from "../repository.js";
import { agentHandlers } from "./agents.js";

const directoryAgent: AgentRow = {
  id: "directory-agent",
  workspace_id: "w1",
  space_id: "default",
  space_ids_json: '["default"]',
  type: "directory",
  name: "runner:project",
  description: "Default directory agent",
  instruction: "",
  model: null,
  tools_json: "[]",
  skill_tags_json: '["default"]',
  tags_json: '["default"]',
  runner: "runner",
  directory: "/workspace/project",
  compact_percent: null,
  compact_tokens: null,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
};

test("directory agents can change Spaces without changing their runner or directory", async () => {
  const patches: Array<Parameters<DecodeRepositoryService["updateAgent"]>[2]> = [];
  const repo = {
    getAgent: () => Effect.succeed(directoryAgent),
    updateAgent: (_workspaceId: string, _id: string, patch: Parameters<DecodeRepositoryService["updateAgent"]>[2]) => {
      patches.push(patch);
      return Effect.succeed({
        ...directoryAgent,
        space_id: patch.spaceIds?.[0] ?? directoryAgent.space_id,
        space_ids_json: JSON.stringify(patch.spaceIds ?? [directoryAgent.space_id]),
      });
    },
  } as unknown as DecodeRepositoryService;
  const invocation = { actor: { kind: "user", userId: "u1", workspaceId: "w1", spaceFilter: { kind: "selected", ids: ["default"] } } } as never;
  const update = agentHandlers["agents.update"]!({
    id: directoryAgent.id,
    spaceIds: ["research", "engineering"],
    runner: "another-runner",
    directory: "/another/directory",
  }) as Effect.Effect<any, any, CurrentInvocation | DecodeRepository>;

  const result = await Effect.runPromise(update.pipe(Effect.provideService(CurrentInvocation, invocation), Effect.provideService(DecodeRepository, repo)));

  assert.deepEqual(result.spaceIds, ["research", "engineering"]);
  assert.equal(result.spaceId, "research");
  assert.deepEqual(patches[0]?.spaceIds, ["research", "engineering"]);
  assert.equal(patches[0]?.runner, undefined);
  assert.equal(patches[0]?.directory, undefined);
});
