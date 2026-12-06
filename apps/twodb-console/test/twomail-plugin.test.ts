import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { Client } from "pg";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as path from "node:path";
import { cleanupTestWorkDir } from "./test-utils.js";
import { stagePluginForTest } from "./stage-plugin.js";
import { createSqliteDb } from "@twodb/core-data/db";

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

describe("TwoMail Effect plugin", { skip: !enabled }, () => {
  it("installs, migrates, serves UI assets and exposes scoped mail RPCs", { timeout: 180_000 }, async () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const workDir = await fs.mkdtemp("/tmp/twodb-twomail-test-");
    // Never stage the real twomail id: provisioning would rotate its live PostgreSQL role password.
    const staged = await stagePluginForTest(root, workDir, "plugins/twomail", "TwoMail (integration)");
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
          AUTH_SECRET: `twomail-test-${crypto.randomUUID()}`,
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
        request(`/api/plugins/${pluginId}/${method}`, { token, body: { workspaceId, spaceIds: [spaceId], allSpaces: false, payload } });

      const listed = await raw("accounts.list");
      assert.equal(listed.status, 200, `${JSON.stringify(listed.body)}\n${logs.slice(-6000)}`);
      assert.deepEqual(listed.body.value, []);
      const initialSettings = await raw("settings.get");
      assert.equal(initialSettings.status, 200, JSON.stringify(initialSettings.body));
      assert.deepEqual(initialSettings.body.value, { allowedHosts: [] });
      const savedSettings = await raw("settings.update", { allowedHosts: [" SMTP.example.com ", "smtp.example.com", "IMAP.example.com"] });
      assert.equal(savedSettings.status, 200, JSON.stringify(savedSettings.body));
      assert.deepEqual(savedSettings.body.value, { allowedHosts: ["imap.example.com", "smtp.example.com"] });
      assert.deepEqual((await raw("settings.get")).body.value, savedSettings.body.value);
      const policyFile = JSON.parse(await fs.readFile(path.join(workDir, "plugins", pluginId, "data", "mail-policy.json"), "utf8"));
      assert.deepEqual(policyFile, savedSettings.body.value);
      assert.equal((await raw("settings.update", { allowedHosts: ["https://imap.example.com"] })).status, 400);
      assert.deepEqual((await raw("settings.get")).body.value, savedSettings.body.value);
      const identityDb = createSqliteDb<{ console_user: { id: string; is_superadmin: number } }>({
        file: path.join(workDir, "console", "control-plane.sqlite"),
      });
      await identityDb.updateTable("console_user").set({ is_superadmin: 0 }).where("id", "=", identity.userId).execute();
      for (const denied of [await raw("settings.get"), await raw("settings.update", { allowedHosts: ["evil.example.com"] })]) {
        assert.equal(denied.status, 403, JSON.stringify(denied.body));
        assert.equal(denied.body.error, "superadmin_required");
      }
      await identityDb.updateTable("console_user").set({ is_superadmin: 1 }).where("id", "=", identity.userId).execute();
      await identityDb.destroy();
      assert.deepEqual((await raw("settings.get")).body.value, savedSettings.body.value);
      assert.equal((await raw("messages.list", { accountId: "missing" })).status, 404);
      const forbidden = await raw("accounts.create", {
        spaceId,
        name: "Denied",
        address: "me@example.com",
        connection: { username: "me", password: "not-used", imapHost: "localhost", smtpHost: "localhost" },
      });
      assert.equal(forbidden.status, 400);
      assert.equal(forbidden.body.code, "mail_host_forbidden");
      assert.ok(!JSON.stringify(forbidden.body).includes("not-used"));
      assert.equal((await raw("messages.send", { accountId: "missing", requestId: "invalid" })).status, 400);
      const invalidSecret = "never-return-this-password";
      const invalid = await raw("accounts.create", {
        spaceId,
        name: "Invalid",
        address: "me@example.com",
        connection: { username: "me", password: invalidSecret.repeat(200), imapHost: "imap.example.com", smtpHost: "smtp.example.com" },
      });
      assert.equal(invalid.status, 400);
      assert.ok(!JSON.stringify(invalid.body).includes(invalidSecret));
      assert.ok(!JSON.stringify(invalid.body).includes("imap.example.com"));

      const otherSpace = await request("/api/spaces", { token, body: { workspaceId, name: "TwoMail excluded Space" } });
      assert.equal(otherSpace.status, 201, JSON.stringify(otherSpace.body));
      const excludedId = otherSpace.body.space.id;
      const excluded = await request(`/api/plugins/${pluginId}/accounts.create`, {
        token,
        body: {
          workspaceId,
          spaceIds: [spaceId],
          allSpaces: false,
          payload: {
            spaceId: excludedId,
            name: "Wrong scope",
            address: "me@example.com",
            connection: { username: "me", password: "not-used", imapHost: "imap.example.com", smtpHost: "smtp.example.com" },
          },
        },
      });
      assert.equal(excluded.status, 403, JSON.stringify(excluded.body));
      assert.equal(excluded.body.code, "space_forbidden");

      const assets = await request(`/plugin-assets/${pluginId}/ui.css`, { token });
      assert.equal(assets.status, 200);
      assert.ok(assets.body.includes(".mail-app"));
      const js = await request(`/plugin-assets/${pluginId}/ui.js`, { token });
      assert.equal(js.status, 200);
      assert.ok(js.body.includes("TwoMail"));
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) {
        if (child.pid) process.kill(-child.pid, "SIGTERM");
        else child.kill("SIGTERM");
        const force = setTimeout(() => {
          if (child?.pid) process.kill(-child.pid, "SIGKILL");
        }, 7000);
        await once(child, "close");
        clearTimeout(force);
      }
      await cleanupTestWorkDir(workDir);
      const identifier = `plugin_${pluginId.replaceAll("-", "_")}`;
      const admin = new Client({ connectionString: process.env.POSTGRES_ADMIN_URL ?? "postgres://twodb:twodb@localhost:5432/twodb" });
      await admin.connect();
      try {
        await admin.query(`drop schema if exists ${admin.escapeIdentifier(identifier)} cascade`);
        await admin.query(`drop role if exists ${admin.escapeIdentifier(identifier)}`);
      } finally {
        await admin.end();
      }
    }
  });
});
