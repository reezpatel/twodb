import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Effect } from "effect";
import { CurrentInvocation } from "@twodb/plugin-sdk/server";
import { directoryHandlers } from "./directories.js";
import { DecodeRepository } from "../repository.js";

const row = {
  id: "dir-1",
  workspace_id: "w1",
  space_id: "default",
  runner: "luffy",
  path: "/Users/reezpatel/Workspace/saaf-monorepo",
  title: "monorepo",
  default_model: null,
  project_settings_json: "{}",
  created_at: "now",
  updated_at: "now",
};

describe("combined registered directory listing", () => {
  it("includes a registered directory when there are no sessions", async () => {
    const repo = {
      listDirectories: () => Effect.succeed([row]),
      listSessions: () => Effect.succeed([]),
    };
    const rows = await Effect.runPromise(
      directoryHandlers["directories.list"]!({}).pipe(
        Effect.provideService(DecodeRepository, repo as any),
        Effect.provideService(CurrentInvocation, {
          actor: { kind: "user", userId: "u1", workspaceId: "w1", spaceFilter: { kind: "all", ids: [] } },
        } as any),
      ) as Effect.Effect<any[]>,
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, "dir-1");
    assert.equal(rows[0].directory, row.path);
    assert.equal(rows[0].sessions, 0);
  });
});
