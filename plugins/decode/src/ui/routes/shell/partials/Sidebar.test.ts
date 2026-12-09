import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { directoryGroups } from "./Sidebar.js";
import type { DirectoryInfo, SessionInfo } from "../../../lib/decode-client.js";

const directory: DirectoryInfo = {
  id: "dir-1",
  spaceId: "default",
  runner: "luffy",
  path: "/Users/reezpatel/Workspace/saaf-monorepo",
  title: "monorepo",
  defaultModel: null,
  projectSettings: {},
};

describe("registered directory sidebar groups", () => {
  it("shows a newly registered directory before its first session", () => {
    const groups = directoryGroups([directory], [], false);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].label, "monorepo");
    assert.equal(groups[0].dir?.id, "dir-1");
    assert.deepEqual(groups[0].sessions, []);
  });

  it("keeps empty registrations out of the archive view and counts their later sessions", () => {
    assert.deepEqual(directoryGroups([directory], [], true), []);
    const session = { id: "s1", agentId: null, runner: directory.runner, directory: directory.path, archivedAt: null } as SessionInfo;
    assert.deepEqual(
      directoryGroups([directory], [session], false)[0].sessions.map((item) => item.id),
      ["s1"],
    );
  });
});
