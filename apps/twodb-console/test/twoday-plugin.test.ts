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

describe("TwoDay Effect plugin", { skip: !enabled }, () => {
  it("runs the calendar/event lifecycle, all-day boundaries, offset normalization and scoping against the real runtime", { timeout: 180_000 }, async () => {
    const root = path.resolve(import.meta.dirname, "../../..");
    const workDir = await fs.mkdtemp("/tmp/twodb-twoday-test-");
    // Stage under a unique id: installing the real `twoday` id would rotate the live plugin's PostgreSQL password.
    const staged = await stagePluginForTest(root, workDir, "plugins/twoday", "TwoDay (integration)");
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
          AUTH_SECRET: `twoday-test-${crypto.randomUUID()}`,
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
      /** Typed plugin failures surface as HTTP errors: assert the mapped status + error code. */
      const failsWith = async (method: string, payload: unknown, status: number, code?: string) => {
        const response = await raw(method, payload);
        assert.equal(response.status, status, `${method}(${JSON.stringify(payload)}): ${JSON.stringify(response.body)}\n${logs.slice(-3000)}`);
        if (code) assert.equal(response.body.error, code, `${method}: expected ${code}, got ${JSON.stringify(response.body)}`);
      };

      // --- calendars are Space-scoped -------------------------------------------------------------
      const work = await invoke("calendars.create", { spaceId, name: "Work" });
      assert.equal(work.name, "Work");
      assert.equal(work.spaceId, spaceId);
      assert.equal(work.color, "#235d42");
      const listed = await invoke("calendars.list");
      assert.ok(listed.some((c: any) => c.id === work.id));

      // A calendar in a Space the caller cannot act in is rejected (403 space_forbidden).
      await failsWith("calendars.create", { spaceId: "foreign-space", name: "No" }, 403, "space_forbidden");

      // --- timed events: offset-aware input normalizes to UTC --------------------------------------
      const meeting = await invoke("events.create", {
        calendarId: work.id,
        title: "Meeting",
        startAt: "2026-03-02T10:00:00+02:00",
        endAt: "2026-03-02T11:00:00+02:00",
      });
      assert.equal(meeting.startAt, "2026-03-02T08:00:00.000Z");
      assert.equal(meeting.endAt, "2026-03-02T09:00:00.000Z");
      assert.equal(meeting.description, "");
      assert.equal(meeting.allDay, false);

      // Invalid intervals and mixed field sets are 400 invalid_input.
      await failsWith(
        "events.create",
        { calendarId: work.id, title: "Zero", startAt: "2026-03-02T10:00:00Z", endAt: "2026-03-02T10:00:00Z" },
        400,
        "invalid_input",
      );
      await failsWith(
        "events.create",
        {
          calendarId: work.id,
          title: "Mixed",
          allDay: true,
          startDate: "2026-03-01",
          endDate: "2026-03-02",
          startAt: "2026-03-02T10:00:00Z",
          endAt: "2026-03-02T11:00:00Z",
        },
        400,
        "invalid_input",
      );

      // --- all-day events: exclusive date end ------------------------------------------------------
      const dayOff = await invoke("events.create", {
        calendarId: work.id,
        title: "Day off",
        allDay: true,
        startDate: "2026-03-01",
        endDate: "2026-03-02",
      });
      assert.equal(dayOff.startDate, "2026-03-01");
      assert.equal(dayOff.endDate, "2026-03-02");
      assert.equal(dayOff.startAt, null);

      // A one-day event on 2026-03-02 (end 2026-03-03) overlaps [03-02, 03-03).
      await invoke("events.create", { calendarId: work.id, title: "One day", allDay: true, startDate: "2026-03-02", endDate: "2026-03-03" });

      // --- bounded range queries: overlap semantics + validation -----------------------------------
      const onSecond = await invoke("events.list", { from: "2026-03-02", to: "2026-03-03" });
      assert.equal(onSecond.filter((e: any) => e.allDay).length, 1, "only the 03-02 all-day event overlaps");
      assert.ok(
        onSecond.some((e: any) => e.title === "Meeting"),
        "timed event on 03-02 overlaps",
      );
      const onFirst = await invoke("events.list", { from: "2026-03-01", to: "2026-03-02" });
      assert.equal(onFirst.filter((e: any) => e.allDay).length, 1, "only the 03-01 all-day event overlaps");

      await failsWith("events.list", { from: "2026-03-02", to: "2026-03-01" }, 400, "invalid_range"); // reversed
      await failsWith("events.list", { from: "2026-01-01", to: "2028-01-01" }, 400, "invalid_range"); // > 366 days
      await failsWith("events.list", { from: "2026-02-30", to: "2026-03-02" }, 400, "invalid_input"); // not a real date

      // calendarId narrows the query.
      const onlyCal = await invoke("events.list", { from: "2026-03-01", to: "2026-03-04", calendarId: work.id });
      assert.equal(onlyCal.length, 3);

      // --- replace (PUT) semantics ------------------------------------------------------------------
      const updated = await invoke("events.replace", {
        id: meeting.id,
        calendarId: work.id,
        title: "Updated",
        startAt: "2026-03-02T10:00:00.000Z",
        endAt: "2026-03-02T11:00:00.000Z",
      });
      assert.equal(updated.title, "Updated");
      assert.equal(updated.startAt, "2026-03-02T10:00:00.000Z");
      // calendarId cannot change: the update is scoped to the event's own calendar.
      await failsWith(
        "events.replace",
        { id: meeting.id, calendarId: "cal_other", title: "Hijack", startAt: "2026-03-02T10:00:00Z", endAt: "2026-03-02T11:00:00Z" },
        404,
        "event_not_found",
      );

      // --- delete is permanent -----------------------------------------------------------------------
      const gone = await invoke("events.delete", { id: dayOff.id });
      assert.equal(gone.ok, true);
      await failsWith("events.delete", { id: dayOff.id }, 404, "event_not_found"); // already gone
      const afterDelete = await invoke("events.list", { from: "2026-03-01", to: "2026-03-04" });
      assert.ok(!afterDelete.some((e: any) => e.id === dayOff.id));

      // --- events in a calendar the caller cannot see never surface ---------------------------------
      const foreign = await invoke("events.list", { from: "2026-03-01", to: "2026-03-04" }, ["foreign-space"]);
      assert.equal(foreign.length, 0);
      const foreignCalendars = await invoke("calendars.list", [], ["foreign-space"]);
      assert.equal(foreignCalendars.length, 0);
    } finally {
      if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
      await cleanupTestWorkDir(workDir);
    }
  });
});
