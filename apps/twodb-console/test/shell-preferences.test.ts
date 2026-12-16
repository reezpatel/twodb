import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { createSqliteDb } from "@twodb/core-data/db";
import { migrate } from "../src/db/store.js";
import type { ConsoleDatabase, ConsoleDb } from "../src/db/schema.js";
import { getShellPreference, isShellPreferenceKey, setShellPreference, shellPreferenceValueError } from "../src/preferences/console-store.js";
import { registerShellPreferences, type PreferenceIdentity } from "../src/preferences/routes.js";

async function withDb(run: (db: ConsoleDatabase) => Promise<void>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "twodb-console-preferences-test-"));
  const db = createSqliteDb<ConsoleDb>({ file: path.join(dir, "console.sqlite") });
  try {
    await migrate(db);
    await run(db);
  } finally {
    await db.destroy();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function addUser(db: ConsoleDatabase, userId: string) {
  const now = new Date().toISOString();
  await db.insertInto("console_user").values({ id: userId, name: userId, is_superadmin: 0, created_at: now }).execute();
}

/** Creates the workspace (if new) with its default Space and makes the user a member of it. */
async function addMembership(db: ConsoleDatabase, userId: string, workspaceId: string) {
  const now = new Date().toISOString();
  const exists = await db.selectFrom("workspace").select("id").where("id", "=", workspaceId).executeTakeFirst();
  if (!exists) {
    await db.insertInto("workspace").values({ id: workspaceId, name: workspaceId, created_at: now }).execute();
    await db
      .insertInto("space")
      .values({ id: `${workspaceId}-default`, workspace_id: workspaceId, name: "default", created_at: now })
      .execute();
  }
  await db.insertInto("workspace_member").values({ workspace_id: workspaceId, user_id: userId, role: "member", created_at: now }).execute();
}

async function seed(db: ConsoleDatabase, userId: string, workspaceId: string) {
  await db
    .selectFrom("console_user")
    .select("id")
    .where("id", "=", userId)
    .executeTakeFirst()
    .then(async (row) => {
      if (!row) await addUser(db, userId);
    });
  await addMembership(db, userId, workspaceId);
}

describe("console shell preferences (store)", () => {
  it("starts unset, upserts per user + workspace, and isolates both dimensions", async () => {
    await withDb(async (db) => {
      await seed(db, "alice", "alpha");
      await seed(db, "alice", "beta");
      await seed(db, "bob", "alpha");
      assert.equal(await getShellPreference(db, "alice", "alpha", "sidebar.favoriteApps"), undefined, "never set reads as undefined");

      await setShellPreference(db, "alice", "alpha", "sidebar.favoriteApps", ["decode", "keypad"]);
      assert.deepEqual(await getShellPreference(db, "alice", "alpha", "sidebar.favoriteApps"), ["decode", "keypad"]);
      assert.equal(await getShellPreference(db, "alice", "beta", "sidebar.favoriteApps"), undefined, "same user, other workspace: untouched");
      assert.equal(await getShellPreference(db, "bob", "alpha", "sidebar.favoriteApps"), undefined, "other user, same workspace: untouched");

      await setShellPreference(db, "alice", "alpha", "sidebar.favoriteApps", ["decode"]);
      assert.deepEqual(await getShellPreference(db, "alice", "alpha", "sidebar.favoriteApps"), ["decode"], "second write replaces the first");
      const rows = await db.selectFrom("console_preference").selectAll().execute();
      assert.equal(rows.length, 1, "upsert does not create a second row");
    });
  });

  it("accepts an explicit empty list (user unstarred everything) as a real choice", async () => {
    await withDb(async (db) => {
      await seed(db, "alice", "alpha");
      await setShellPreference(db, "alice", "alpha", "sidebar.favoriteApps", []);
      assert.deepEqual(await getShellPreference(db, "alice", "alpha", "sidebar.favoriteApps"), []);
    });
  });

  it("validates keys and the favourites value shape", () => {
    assert.equal(isShellPreferenceKey("sidebar.favoriteApps"), true);
    assert.equal(isShellPreferenceKey("sidebar.other"), false, "only known keys are accepted");
    assert.equal(isShellPreferenceKey("Sidebar.favoriteApps"), false, "keys are case-sensitive");
    assert.equal(isShellPreferenceKey("sidebar.favoriteApps "), false, "no whitespace");
    assert.equal(isShellPreferenceKey("sidebar favoriteApps"), false, "no spaces");
    assert.equal(isShellPreferenceKey(""), false);
    assert.equal(shellPreferenceValueError("sidebar.favoriteApps", ["a", "b"]), null);
    assert.equal(shellPreferenceValueError("sidebar.favoriteApps", []), null);
    assert.ok(shellPreferenceValueError("sidebar.favoriteApps", "decode"), "a bare string is not a list");
    assert.ok(shellPreferenceValueError("sidebar.favoriteApps", ["a", 1]), "non-string ids are rejected");
    assert.ok(shellPreferenceValueError("sidebar.favoriteApps", ["a", "a"]), "duplicates are rejected");
    assert.ok(shellPreferenceValueError("sidebar.favoriteApps", [""]), "empty ids are rejected");
  });
});

describe("console shell preferences (HTTP)", () => {
  async function withApp(db: ConsoleDatabase, identityByCookie: Record<string, PreferenceIdentity | null>) {
    const app: FastifyInstance = Fastify();
    app.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
    registerShellPreferences(app, {
      db,
      user: async (req, reply) => {
        const identity = identityByCookie[(req.headers as any).cookie ?? ""] ?? null;
        if (!identity) {
          await reply.code(401).send({ error: "unauthorized" });
          return null;
        }
        return identity;
      },
      jsonBody: (req) => (typeof req.body === "string" || Buffer.isBuffer(req.body) ? JSON.parse(String(req.body || "{}")) : (req.body ?? {})) as any,
    });
    await app.ready();
    return app;
  }

  it("requires a session, a known key and membership of the workspace", async () => {
    await withDb(async (db) => {
      await seed(db, "alice", "alpha");
      await seed(db, "alice", "beta");
      const alice: PreferenceIdentity = { user: { id: "alice" }, memberships: [{ workspace_id: "alpha" }, { workspace_id: "beta" }] };
      const app = await withApp(db, { alice });

      assert.equal((await app.inject({ method: "GET", url: "/api/preferences/sidebar.favoriteApps?workspaceId=alpha" })).statusCode, 401, "no cookie");
      const forbidden = await app.inject({ method: "GET", url: "/api/preferences/sidebar.favoriteApps?workspaceId=nope", headers: { cookie: "alice" } });
      assert.equal(forbidden.statusCode, 403);
      assert.equal(forbidden.json().error, "workspace_forbidden");
      const unknown = await app.inject({ method: "GET", url: "/api/preferences/sidebar.other?workspaceId=alpha", headers: { cookie: "alice" } });
      assert.equal(unknown.statusCode, 404);
      const unauthedPut = await app.inject({ method: "PUT", url: "/api/preferences/sidebar.favoriteApps", payload: { workspaceId: "alpha", value: ["x"] } });
      assert.equal(unauthedPut.statusCode, 401);
      const forbiddenPut = await app.inject({
        method: "PUT",
        url: "/api/preferences/sidebar.favoriteApps",
        headers: { cookie: "alice" },
        payload: { workspaceId: "nope", value: ["x"] },
      });
      assert.equal(forbiddenPut.statusCode, 403);
      const rows = await db.selectFrom("console_preference").selectAll().execute();
      assert.equal(rows.length, 0, "rejected requests write nothing");
      await app.close();
    });
  });

  it("round-trips favourites, returns null until set, and is per workspace", async () => {
    await withDb(async (db) => {
      await seed(db, "alice", "alpha");
      await seed(db, "alice", "beta");
      const alice: PreferenceIdentity = { user: { id: "alice" }, memberships: [{ workspace_id: "alpha" }, { workspace_id: "beta" }] };
      const app = await withApp(db, { alice });
      const h = { cookie: "alice" };

      const before = await app.inject({ method: "GET", url: "/api/preferences/sidebar.favoriteApps?workspaceId=alpha", headers: h });
      assert.equal(before.statusCode, 200);
      assert.equal(before.headers["cache-control"], "no-store");
      assert.equal(before.json().value, null, "unset preference is reported as null, not omitted");
      assert.equal(before.json().workspaceId, "alpha");

      const put = await app.inject({
        method: "PUT",
        url: "/api/preferences/sidebar.favoriteApps",
        headers: h,
        payload: { workspaceId: "alpha", value: ["decode", "keypad"] },
      });
      assert.equal(put.statusCode, 200);
      assert.deepEqual(put.json().value, ["decode", "keypad"]);

      const after = await app.inject({ method: "GET", url: "/api/preferences/sidebar.favoriteApps?workspaceId=alpha", headers: h });
      assert.deepEqual(after.json().value, ["decode", "keypad"]);
      const other = await app.inject({ method: "GET", url: "/api/preferences/sidebar.favoriteApps?workspaceId=beta", headers: h });
      assert.equal(other.json().value, null, "stars are scoped to the workspace they were set in");

      const empty = await app.inject({ method: "PUT", url: "/api/preferences/sidebar.favoriteApps", headers: h, payload: { workspaceId: "alpha", value: [] } });
      assert.equal(empty.statusCode, 200);
      assert.deepEqual(empty.json().value, []);
      const cleared = await app.inject({ method: "GET", url: "/api/preferences/sidebar.favoriteApps?workspaceId=alpha", headers: h });
      assert.deepEqual(cleared.json().value, [], "an explicit empty list is kept (not collapsed back to null)");
      await app.close();
    });
  });

  it("rejects malformed values with 400 and leaves the stored preference alone", async () => {
    await withDb(async (db) => {
      await seed(db, "alice", "alpha");
      const alice: PreferenceIdentity = { user: { id: "alice" }, memberships: [{ workspace_id: "alpha" }] };
      const app = await withApp(db, { alice });
      const h = { cookie: "alice" };
      await setShellPreference(db, "alice", "alpha", "sidebar.favoriteApps", ["decode"]);
      for (const value of ["decode", [1], ["a", "a"], null, { id: "x" }]) {
        const res = await app.inject({ method: "PUT", url: "/api/preferences/sidebar.favoriteApps", headers: h, payload: { workspaceId: "alpha", value } });
        assert.equal(res.statusCode, 400, `expected 400 for ${JSON.stringify(value)}`);
        assert.equal(res.json().error, "invalid_preference");
      }
      assert.deepEqual(await getShellPreference(db, "alice", "alpha", "sidebar.favoriteApps"), ["decode"]);
      await app.close();
    });
  });
});
