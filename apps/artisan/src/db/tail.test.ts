import assert from "node:assert/strict";
import { test } from "node:test";
import { createArtisanRepo } from "./repository.js";

/** Minimal Kysely-ish fake: just the select chain listSessionMessagesTail uses. */
function fakeDb(rows: Array<{ id: string; session_id: string; role: string; created_at: string }>) {
  const q = (list: typeof rows) => ({
    selectAll: () => q(list),
    where: (col: string, op: string, v: string) =>
      q(list.filter((r) => (op === "=" ? (r as any)[col] === v : op === "<" ? (r as any)[col] < v : (r as any)[col] >= v))),
    orderBy: (_c: string, dir: string) =>
      q([...list].sort((a, b) => (dir === "desc" ? b.created_at.localeCompare(a.created_at) : a.created_at.localeCompare(b.created_at)))),
    limit: (n: number) => q(list.slice(0, n)),
    execute: async () => list,
  });
  return { selectFrom: () => q(rows) } as never;
}

test("transcript tail returns a session that has no user message (old subagent children)", async () => {
  const repo = createArtisanRepo(
    fakeDb([
      { id: "a1", session_id: "s", role: "assistant", created_at: "2026-01-01T00:00:01Z" },
      { id: "a2", session_id: "s", role: "assistant", created_at: "2026-01-01T00:00:02Z" },
    ]),
  );
  const out = await repo.listSessionMessagesTail("s", 20);
  assert.deepEqual(
    out.messages.map((m) => m.id),
    ["a1", "a2"],
  );
  assert.equal(out.hasMore, false);
});

test("paging back past the first round stays empty for such sessions", async () => {
  const repo = createArtisanRepo(fakeDb([{ id: "a1", session_id: "s", role: "assistant", created_at: "2026-01-01T00:00:01Z" }]));
  assert.deepEqual((await repo.listSessionMessagesTail("s", 20, "2026-01-01T00:00:01Z")).messages, []);
});

test("normal sessions still window on user messages", async () => {
  const repo = createArtisanRepo(
    fakeDb([
      { id: "u1", session_id: "s", role: "user", created_at: "2026-01-01T00:00:01Z" },
      { id: "a1", session_id: "s", role: "assistant", created_at: "2026-01-01T00:00:02Z" },
      { id: "u2", session_id: "s", role: "user", created_at: "2026-01-01T00:00:03Z" },
      { id: "a2", session_id: "s", role: "assistant", created_at: "2026-01-01T00:00:04Z" },
    ]),
  );
  const out = await repo.listSessionMessagesTail("s", 1);
  assert.deepEqual(
    out.messages.map((m) => m.id),
    ["u2", "a2"],
  );
  assert.equal(out.hasMore, true);
});
