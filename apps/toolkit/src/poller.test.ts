import assert from "node:assert/strict";
import { test } from "node:test";
import { startPoller } from "./poller.js";

const HOUR = 60 * 60_000;

/** Just enough Kysely surface for the poller: selectFrom().selectAll().where()….execute()/executeTakeFirst(). */
function fakeDb(rows: any[]) {
  const q = (list: any[]) => ({
    selectAll: () => q(list),
    where: (col: string, _op: string, v: unknown) => q(list.filter((r) => r[col] === v)),
    execute: async () => list,
    executeTakeFirst: async () => list[0],
  });
  return { selectFrom: () => q(rows) } as any;
}

function setup(row: Partial<any>, outcome: () => Promise<{ status: any; message: string | null }>) {
  const full: any = {
    id: "i1",
    workspace_id: "w",
    template_id: "reddit",
    name: "My Reddit",
    enabled: 1,
    config_json: "{}",
    health_status: "action_required",
    health_error: "Not logged in" as string | null,
    health_checked_at: new Date().toISOString(),
    ...row,
  };
  const writes: Array<[string, string | null]> = [];
  const repo: any = {
    instances: {
      getLive: async () => ({ row: full, config: { browser: "bl1" } }),
      setHealth: async (_w: string, _id: string, status: string, err: string | null) => {
        writes.push([status, err]);
        full.health_status = status;
        full.health_error = err;
        full.health_checked_at = new Date().toISOString();
      },
    },
    state: { get: async () => undefined, set: async () => {} },
  };
  const checks: number[] = [];
  const poller = startPoller({
    db: fakeDb([full]),
    repo,
    publish: async () => {},
    log: () => {},
    evaluateHealth: async () => {
      checks.push(Date.now());
      return outcome();
    },
  });
  return { poller, writes, checks, full };
}

test("an action_required instance is re-checked hourly and clears itself once logged in", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  let loggedIn = false;
  const { poller, writes, checks } = setup({}, async () =>
    loggedIn ? { status: "ok", message: null } : { status: "action_required", message: "Not logged in" },
  );

  t.mock.timers.tick(30 * 60_000); // 30 min after the last check: too early
  await new Promise((r) => setImmediate(r));
  assert.equal(checks.length, 0);

  t.mock.timers.tick(31 * 60_000); // > 1h: first recheck, still logged out
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  assert.equal(checks.length, 1);
  assert.deepEqual(writes.at(-1), ["action_required", "Not logged in"]);

  t.mock.timers.tick(30 * 60_000); // checked_at was refreshed, so another 30 min is too early
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  assert.equal(checks.length, 1);

  loggedIn = true; // the human logs in
  t.mock.timers.tick(HOUR);
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  assert.equal(checks.length, 2);
  assert.deepEqual(writes.at(-1), ["ok", null]);
  poller.stop();
});

test("healthy and error instances are not re-checked", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  for (const status of ["ok", "error", "running"]) {
    const { poller, checks } = setup({ health_status: status }, async () => ({ status: "ok", message: null }));
    t.mock.timers.tick(3 * HOUR);
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    assert.equal(checks.length, 0, `${status} must not be re-checked`);
    poller.stop();
  }
});

test("a template without recheckIntervalMs is left alone", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const { poller, checks } = setup({ template_id: "plane" }, async () => ({ status: "ok", message: null }));
  t.mock.timers.tick(3 * HOUR);
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  assert.equal(checks.length, 0);
  poller.stop();
});
