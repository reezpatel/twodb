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

describe("Tactick Effect plugin", { skip: !enabled }, () => {
  it("installs, migrates and serves the simplified board/ticket RPC surface", { timeout: 180_000 }, async () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const workDir = await fs.mkdtemp("/tmp/twodb-tactick-test-");
    const staged = await stagePluginForTest(root, workDir, "plugins/tactick", "Tactick (integration)");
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
          AUTH_SECRET: `tactick-test-${crypto.randomUUID()}`,
          DOMAIN: "localhost",
          CONSOLE_URL: `http://localhost:${port}`,
          HOST: "127.0.0.1",
          PORT: String(port),
          PUBLIC_SCHEME: "http",
          TWODB_DEV_AUTH: "true",
          PRE_INSTALL_PLUGIN: staged.source,
          PLUGIN_WATCH_LOCAL: "false",
          POSTGRES_ADMIN_URL: process.env.POSTGRES_ADMIN_URL ?? "postgres://twodb:twodb@localhost:5432/twodb",
          S3_ENDPOINT: process.env.S3_ENDPOINT ?? process.env.TWODB_S3_ENDPOINT ?? "http://localhost:9000",
          S3_REGION: process.env.S3_REGION ?? process.env.TWODB_S3_REGION ?? "us-east-1",
          S3_BUCKET: process.env.S3_BUCKET ?? process.env.TWODB_S3_BUCKET ?? "twodb",
          S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID ?? process.env.TWODB_S3_ACCESS_KEY_ID ?? "twodb",
          S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY ?? process.env.TWODB_S3_SECRET_ACCESS_KEY ?? "twodb-secret",
          S3_FORCE_PATH_STYLE: process.env.S3_FORCE_PATH_STYLE ?? process.env.TWODB_S3_FORCE_PATH_STYLE ?? "true",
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
          /* static asset */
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
      const raw = (method: string, payload: unknown = {}) =>
        request(`/api/plugins/${pluginId}/${method}`, { token, body: { workspaceId, spaceIds: [spaceId], payload } });

      // ── boards: only Space, prefix and name are needed ─────────────────────────────────────────
      assert.deepEqual((await raw("boards.list")).body.value, []);
      const created = await raw("boards.create", { spaceId, prefix: "eng", name: "Engineering" });
      assert.equal(created.status, 200, JSON.stringify(created.body));
      const board = created.body.value;
      assert.equal(board.prefix, "ENG");
      assert.equal(board.name, "Engineering");
      assert.equal(board.spaceId, spaceId);
      assert.equal("nextSequence" in board, false);
      assert.equal("createdBy" in board, false);
      assert.equal((await raw("boards.create", { spaceId, prefix: "ENG", name: "Duplicate" })).status, 409);
      assert.equal((await raw("boards.create", { spaceId, prefix: "1BAD", name: "Invalid" })).status, 400);

      const config = await raw("config.get", { boardId: "ENG" });
      assert.equal(config.status, 200);
      assert.ok(config.body.value.statuses.length >= 6);
      assert.ok(config.body.value.ticketTypes.length >= 4);
      const done = config.body.value.statuses.find((s: any) => s.category === "done");
      const bug = config.body.value.ticketTypes.find((t: any) => t.name === "Bug");

      // ── direct tickets and per-board sequence numbers ──────────────────────────────────────────
      const t = await raw("tickets.create", {
        boardId: "ENG",
        title: "Ship it",
        priority: "high",
        typeId: bug.id,
        startDate: "2026-01-05",
        dueDate: "2026-01-19",
      });
      assert.equal(t.status, 200, JSON.stringify(t.body));
      const ticket = t.body.value;
      assert.equal(ticket.identifier, "ENG-1");
      assert.equal(ticket.boardId, board.id);
      assert.equal("epicId" in ticket, false);
      assert.equal("milestoneId" in ticket, false);
      assert.equal("projectId" in ticket, false);
      const second = await raw("tickets.create", { boardId: "ENG", title: "Second ticket", statusId: done.id });
      assert.equal(second.status, 200, JSON.stringify(second.body));
      assert.equal(second.body.value.identifier, "ENG-2");

      const listed = await raw("tickets.list", { boardId: "ENG" });
      assert.equal(listed.body.value.items.length, 2);
      assert.equal(listed.body.value.total, 2);
      assert.equal((await raw("tickets.list", { boardId: "ENG", q: "Ship" })).body.value.total, 1);
      assert.equal((await raw("tickets.list", { boardId: "ENG", q: "ENG-1" })).body.value.total, 1);
      assert.equal((await raw("tickets.list", { boardId: "ENG", statusCategory: "done" })).body.value.total, 1);
      assert.equal((await raw("tickets.list", { boardId: "ENG", priority: "high,urgent" })).body.value.total, 1);
      assert.equal((await raw("tickets.list", { boardId: "ENG", dueAfter: "2026-01-01", dueBefore: "2026-01-31" })).body.value.total, 1);
      assert.equal((await raw("tickets.list", { boardId: "ENG", typeId: bug.id })).body.value.total, 1);

      const detail = await raw("tickets.get", { ticketId: "ENG-1" });
      assert.equal(detail.body.value.identifier, "ENG-1");
      assert.equal(detail.body.value.boardPrefix, "ENG");
      const updated = await raw("tickets.update", { ticketId: "ENG-1", statusId: done.id });
      assert.equal(updated.body.value.statusId, done.id);

      // A second board has its own independent ticket counter.
      const other = await raw("boards.create", { spaceId, prefix: "OPS", name: "Operations" });
      assert.equal(other.status, 200);
      const otherTicket = await raw("tickets.create", { boardId: "OPS", title: "Independent" });
      assert.equal(otherTicket.body.value.identifier, "OPS-1");

      // ── retained ticket details ────────────────────────────────────────────────────────────────
      assert.equal((await raw("checklists.create", { ticketId: "ENG-1", title: "QA" })).status, 200);
      assert.equal((await raw("comments.create", { ticketId: "ENG-1", body: "<p>hi</p>" })).status, 200);
      assert.equal((await raw("activity.list", { ticketId: "ENG-1" })).body.value.length >= 1, true);
      assert.equal((await raw("links.create", { ticketId: "ENG-1", targetTicketId: "ENG-2", relation: "relates_to" })).status, 200);

      // ── Space/workspace scoping ────────────────────────────────────────────────────────────────
      const members = await request(`/api/members?workspaceId=${encodeURIComponent(workspaceId)}`, { token });
      assert.equal(members.status, 200, JSON.stringify(members.body));
      assert.ok(members.body.me);
      assert.ok(Array.isArray(members.body.members) && members.body.members.length >= 1);
      const forbidden = await raw("boards.create", { spaceId: "missing-space", prefix: "X", name: "X" });
      assert.equal(forbidden.status, 400);
      assert.equal(forbidden.body.code, "space_not_found");
      assert.equal((await raw("boards.get", { boardId: "NOPE" })).status, 404);
      assert.equal((await raw("tickets.get", { ticketId: "ENG-999" })).status, 404);

      // Old hierarchy and surrounding feature RPCs are gone.
      for (const method of [
        "projects.list",
        "epics.list",
        "milestones.list",
        "documents.list",
        "dashboards.list",
        "notifications.list",
        "search.query",
        "shares.create",
      ]) {
        const removed = await raw(method, {});
        assert.notEqual(removed.status, 200, `${method} should no longer be available`);
      }

      // UI assets served
      const css = await request(`/plugin-assets/${pluginId}/ui.css`, { token });
      assert.equal(css.status, 200);
      assert.ok(css.body.includes("tailwindcss"));
      assert.ok(css.body.length > 1000);
      const js = await request(`/plugin-assets/${pluginId}/ui.js`, { token });
      assert.equal(js.status, 200);
      assert.ok(js.body.includes("Tactick"));
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) {
        const stopping = child;
        try {
          process.kill(-stopping.pid!, "SIGKILL");
        } catch {
          stopping.kill("SIGKILL");
        }
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 2000);
          stopping.once("exit", () => {
            clearTimeout(timer);
            resolve();
          });
        });
        stopping.stdout?.destroy();
        stopping.stderr?.destroy();
      }
      await cleanupTestWorkDir(workDir);
    }
  });
});
