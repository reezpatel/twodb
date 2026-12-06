import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import { cleanupTestWorkDir } from "./test-utils.js";
import { stagePluginForTest } from "./stage-plugin.js";

const enabled = process.env.TWODB_INTEGRATION === "true";
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function freePort() {
  return new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as net.AddressInfo;
      server.close(() => resolve(address.port));
    });
  });
}

describe("TwoDoo Effect plugin", { skip: !enabled }, () => {
  it("runs the boards/lists/tasks/habits lifecycle, scoping and recurrence against the real runtime", { timeout: 180_000 }, async () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const workDir = await fs.mkdtemp("/tmp/twodb-twoodoo-test-");
    // Stage under a unique id: installing the real `twodoo` id would rotate the live plugin's PostgreSQL password.
    const staged = await stagePluginForTest(root, workDir, "plugins/twodoo", "TwoDoo (integration)");
    const pluginId = staged.pluginId;
    const port = await freePort();
    let child: ChildProcess | undefined;
    let logs = "";
    try {
      child = spawn(path.join(root, "apps/twodb-console/node_modules/.bin/tsx"), [path.join(root, "apps/twodb-console/src/index.ts")], {
        cwd: path.join(root, "apps/twodb-console"),
        env: {
          ...process.env,
          WORK_DIR: workDir,
          AUTH_SECRET: `twoodoo-test-${crypto.randomUUID()}`,
          DOMAIN: "localhost",
          CONSOLE_URL: `http://localhost:${port}`,
          HOST: "127.0.0.1",
          PORT: String(port),
          PUBLIC_SCHEME: "http",
          TWODB_DEV_AUTH: "true",
          PRE_INSTALL_PLUGIN: staged.source,
          PLUGIN_WATCH_LOCAL: "false",
          POSTGRES_ADMIN_URL: process.env.POSTGRES_ADMIN_URL ?? "postgres://twodb:twodb@localhost:5432/twodb",
        },
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
      });
      child.stdout?.on("data", (chunk) => {
        logs += chunk;
      });
      child.stderr?.on("data", (chunk) => {
        logs += chunk;
      });
      const request = async (pathname: string, options: { method?: string; token?: string; body?: unknown } = {}) => {
        const response = await fetch(`http://localhost:${port}${pathname}`, {
          method: options.method ?? (options.body === undefined ? "GET" : "POST"),
          headers: {
            ...(options.body === undefined ? {} : { "content-type": "application/json" }),
            ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
          },
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
        });
        const text = await response.text();
        let body: any = text;
        try {
          body = JSON.parse(text);
        } catch {
          /* text */
        }
        return { status: response.status, body };
      };
      let identity: any;
      for (let attempt = 0; attempt < 300; attempt++) {
        const response = await request("/api/dev/bootstrap", { method: "POST", body: {} }).catch(() => null);
        if (response?.status === 200) {
          identity = response.body;
          break;
        }
        if (child.exitCode !== null) break;
        await delay(100);
      }
      assert.ok(identity?.accessToken, logs.slice(-12_000));
      const token = identity.accessToken as string;
      const workspaceId = identity.workspaceId as string;
      const spaceId = identity.spaceId as string;
      const raw = (method: string, payload: unknown = {}, spaces: string[] = [spaceId]) =>
        request(`/api/plugins/${pluginId}/${method}`, { token, body: { workspaceId, spaceIds: spaces, allSpaces: spaces.length === 0, payload } });
      const invoke = async (method: string, payload: unknown = {}, spaces?: string[]) => {
        const response = await raw(method, payload, spaces);
        assert.equal(response.status, 200, `${method}: ${JSON.stringify(response.body)}\n${logs.slice(-6000)}`);
        assert.ok(
          response.body && typeof response.body === "object" && "value" in response.body,
          `${method}: unexpected envelope ${JSON.stringify(response.body)}`,
        );
        return response.body.value;
      };

      // --- overview seeds a default Inbox list on first use --------------------------------------
      // With all-Space access the seed needs an explicit `spaceId` (the console UI resolves it from /api/spaces).
      const overview = await invoke("overview.get", { spaceId }, []);
      assert.equal(overview.lists.length, 1);
      assert.equal(overview.lists[0].name, "Inbox");
      assert.equal(overview.lists[0].spaceId, spaceId);
      const inbox = overview.lists[0];

      // --- lists belong to a Space ---------------------------------------------------------------
      const groceries = await invoke("lists.create", { spaceId, name: "Groceries" });
      assert.equal(groceries.name, "Groceries");
      assert.equal(groceries.spaceId, spaceId);
      const listed = await invoke("lists.list", {});
      assert.ok(listed.some((l: any) => l.id === groceries.id));
      const renamed = await invoke("lists.update", { id: groceries.id, name: "Shopping" });
      assert.equal(renamed.name, "Shopping");

      // --- tasks + tags + checklist -------------------------------------------------------------
      const task = await invoke("tasks.create", { listId: inbox.id, title: "Buy milk", tagNames: ["errand"], priority: "high" });
      assert.equal(task.title, "Buy milk");
      assert.equal(task.priority, "high");
      assert.equal(task.tags.length, 1);
      assert.equal(task.tags[0].name, "errand");

      const item = await invoke("checklist.add", { id: task.id, content: "2 litres" });
      assert.equal(item.checked, false);
      const itemToggled = await invoke("checklist.update", { id: item.id, checked: true });
      assert.equal(itemToggled.checked, true);

      const withChecklist = await invoke("tasks.get", { id: task.id });
      assert.equal(withChecklist.checklistTotal, 1);
      assert.equal(withChecklist.checklistDone, 1);

      // smart list "all" sees the open task
      const all = await invoke("tasks.list", { smart: "all" });
      assert.ok(all.some((t: any) => t.id === task.id));

      // --- recurring completion spawns the next occurrence --------------------------------------
      const today = new Date();
      const recurring = await invoke("tasks.create", {
        listId: inbox.id,
        title: "Daily standup",
        startAt: today.toISOString(),
        endAt: today.toISOString(),
        recurrenceRule: "FREQ=DAILY;INTERVAL=1",
      });
      const completed = await invoke("tasks.complete", { id: recurring.id, done: true });
      assert.equal(completed.task.status, "done");
      assert.ok(completed.spawned, "recurring completion must spawn the next occurrence");
      assert.equal(completed.spawned.title, "Daily standup");
      assert.equal(completed.spawned.status, "open");

      // --- tags list + update/delete -------------------------------------------------------------
      const tags = await invoke("tags.list");
      assert.ok(tags.some((t: any) => t.name === "errand"));
      const tag = tags.find((t: any) => t.name === "errand");
      const recolored = await invoke("tags.update", { id: tag.id, name: "chore" });
      assert.equal(recolored.name, "chore");

      // --- habits --------------------------------------------------------------------------------
      const habit = await invoke("habits.create", { spaceId, name: "Read 20 pages" });
      assert.equal(habit.name, "Read 20 pages");
      const log = await invoke("habits.log", { id: habit.id, date: "2026-01-01", delta: 1 });
      assert.equal(log.count, 1);
      const habits = await invoke("habits.list");
      const found = habits.find((h: any) => h.id === habit.id);
      assert.ok(found, "habit must appear in list");
      assert.ok(found.logs.some((l: any) => l.date === "2026-01-01"));

      // --- space scoping: a foreign Space never reveals data --------------------------------------
      const foreign = await invoke("tasks.list", { smart: "all" }, ["foreign-space"]);
      assert.equal(foreign.length, 0);
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
      await cleanupTestWorkDir(workDir);
    }
  });
});
