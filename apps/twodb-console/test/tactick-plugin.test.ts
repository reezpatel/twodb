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
  it("installs, migrates and serves the full project-management RPC surface", { timeout: 180_000 }, async () => {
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

      // ── projects ──────────────────────────────────────────────────────────────────────────────
      assert.deepEqual((await raw("projects.list")).body.value, []);
      const created = await raw("projects.create", { spaceId, key: "PLAN", name: "Planning" });
      assert.equal(created.status, 200, JSON.stringify(created.body));
      const project = created.body.value;
      assert.equal(project.key, "PLAN");
      assert.equal(project.name, "Planning");

      const config = await raw("config.get", { projectId: "PLAN" });
      assert.equal(config.status, 200);
      assert.ok(config.body.value.statuses.length >= 6);
      assert.ok(config.body.value.ticketTypes.length >= 4);

      // ── tickets ────────────────────────────────────────────────────────────────────────────────
      const t = await raw("tickets.create", { projectId: "PLAN", title: "Ship it" });
      assert.equal(t.status, 200, JSON.stringify(t.body));
      const ticket = t.body.value;
      assert.equal(ticket.identifier, "PLAN-1");

      const listed = await raw("tickets.list", { projectId: "PLAN" });
      assert.equal(listed.body.value.items.length, 1);
      assert.equal(listed.body.value.total, 1);

      const detail = await raw("tickets.get", { ticketId: "PLAN-1" });
      assert.equal(detail.body.value.identifier, "PLAN-1");
      assert.equal(detail.body.value.projectKey, "PLAN");

      const updated = await raw("tickets.update", { ticketId: "PLAN-1", priority: "high" });
      assert.equal(updated.body.value.priority, "high");

      // ── epics / milestones ──────────────────────────────────────────────────────────────────────
      const epic = await raw("epics.create", { projectId: "PLAN", title: "Mobile app" });
      assert.equal(epic.status, 200);
      const epicId = epic.body.value.id;
      const epicList = await raw("epics.list", { projectId: "PLAN" });
      assert.equal(epicList.body.value.length, 1);
      assert.equal(epicList.body.value[0].progress.total, 0);

      const milestone = await raw("milestones.create", { projectId: "PLAN", name: "Sprint 1", startDate: "2026-01-05", endDate: "2026-01-19" });
      assert.equal(milestone.status, 200);

      // ── checks / extras ────────────────────────────────────────────────────────────────────────
      const cl = await raw("checklists.create", { ticketId: "PLAN-1", title: "QA" });
      assert.equal(cl.status, 200);
      const comment = await raw("comments.create", { ticketId: "PLAN-1", body: "<p>hi</p>" });
      assert.equal(comment.status, 200);

      const notif = await raw("notifications.list", {});
      assert.equal(notif.status, 200);

      const search = await raw("search.query", { q: "Ship" });
      assert.equal(search.body.value.tickets.length, 1);

      // ── workspace / member scoping ──────────────────────────────────────────────────────────────
      const members = await request(`/api/members?workspaceId=${encodeURIComponent(workspaceId)}`, { token });
      assert.equal(members.status, 200, JSON.stringify(members.body));
      assert.ok(members.body.me);
      assert.ok(Array.isArray(members.body.members) && members.body.members.length >= 1);

      const forbidden = await raw("projects.create", { spaceId: "missing-space", key: "X", name: "X" });
      assert.equal(forbidden.status, 400);
      assert.equal(forbidden.body.code, "space_not_found");

      // missing project / ticket → 404
      assert.equal((await raw("projects.get", { projectId: "NOPE" })).status, 404);
      assert.equal((await raw("tickets.get", { ticketId: "PLAN-999" })).status, 404);

      // UI assets served
      const css = await request(`/plugin-assets/${pluginId}/ui.css`, { token });
      assert.equal(css.status, 200);
      assert.ok(css.body.includes(".tactick-plugin"));
      const js = await request(`/plugin-assets/${pluginId}/ui.js`, { token });
      assert.equal(js.status, 200);
      assert.ok(js.body.includes("Tactick"));
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
      await cleanupTestWorkDir(workDir);
    }
  });
});
