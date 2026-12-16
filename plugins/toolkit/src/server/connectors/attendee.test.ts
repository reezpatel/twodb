import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { attendeeRequest, AttendeeError, publicBot, publicPage } from "./attendee-api.js";
import { attendeeTemplate, resolveAttendee, ATTENDEE_IMAGE } from "./attendee.js";
import { attendeeEnsureScript, attendeeStatusScript, deploymentEnv } from "./attendee-provision.js";
import { ActionRequiredError, type ConnectorHost, type ConnectorRuntime } from "./types.js";
import type { AttendeePollState } from "./attendee-poller.js";

const config = () =>
  attendeeTemplate.prepareConfig!({
    runner: "private",
    storageMode: "external",
    externalEndpoint: "https://s3.example",
    externalBucket: "recordings",
    externalAccessKeyId: "scope",
    externalSecretAccessKey: "secret",
  }) as Record<string, string>;
function host(respond: (method: string, payload: any) => unknown = () => ({})) {
  const calls: Array<{ method: string; payload: any }> = [];
  return {
    calls,
    value: {
      workspaceId: "ws",
      instanceId: "instance",
      bridge: async (_target: string, method: string, payload: any) => {
        calls.push({ method, payload });
        return respond(method, payload);
      },
      recordingStorage: { issue: async () => ({}), revoke: async () => {} },
    } as unknown as ConnectorHost,
  };
}
const bot = {
  id: "bot_a",
  meeting_url: "https://zoom.us/j/1?pwd=super-secret",
  state: "scheduled",
  events: [],
  metadata: { category: "demo" },
  transcription_state: "not_started",
  recording_state: "not_started",
  join_at: "2026-01-01T00:00:00Z",
  deduplication_key: "unique",
};

void describe("Attendee connector", () => {
  void it("has one project and the explicitly approved core tools", () => {
    assert.equal(attendeeTemplate.id, "attendee");
    assert.deepEqual(
      attendeeTemplate.commands.map((command) => command.name),
      [
        "list_bots",
        "create_bot",
        "get_bot",
        "update_bot",
        "delete_scheduled_bot",
        "leave_bot",
        "get_transcript",
        "get_recording",
        "list_participants",
        "list_participant_events",
        "list_chat_messages",
        "get_status",
        "start",
        "stop",
      ],
    );
    assert.equal(ATTENDEE_IMAGE, "ghcr.io/noah-duncan/attendee:v1.113.0");
    const first = config();
    assert.ok(first.apiKey.length >= 32);
    assert.equal(first.encryptionKey.length, 44);
    assert.equal((attendeeTemplate.prepareConfig!(first) as Record<string, string>).apiKey, first.apiKey);
  });

  void it("requires explicit confirmation before creating or leaving", async () => {
    const h = host((method) => {
      if (method === "proxy.http") return { status: 201, bodyBase64: Buffer.from(JSON.stringify(bot)).toString("base64") };
      return {};
    });
    const rt = { config: config(), host: h.value, getState: async () => ({ provisionedAt: "2026-01-01T00:00:00Z" }) } as ConnectorRuntime;
    await assert.rejects(
      attendeeTemplate.execute("create_bot", { meetingUrl: bot.meeting_url, botName: "Recorder" }, rt),
      (error) => error instanceof AttendeeError && error.status === 409,
    );
    await assert.rejects(attendeeTemplate.execute("leave_bot", { botId: "bot_a" }, rt), (error) => error instanceof AttendeeError && error.status === 409);
    assert.equal(h.calls.length, 0);
    const created = (await attendeeTemplate.execute(
      "create_bot",
      { meetingUrl: bot.meeting_url, botName: "Recorder", confirmed: true, transcription: false },
      rt,
    )) as any;
    assert.equal(created.meeting_url, undefined);
    const request = JSON.parse(Buffer.from(h.calls[0]!.payload.bodyBase64, "base64").toString());
    assert.equal(request.meeting_url, bot.meeting_url);
    assert.deepEqual(request.transcription_settings, { enabled: false });
    assert.ok(!JSON.stringify(created).includes("super-secret"));
  });

  void it("checks scheduled state before deletion", async () => {
    const h = host(() => ({ status: 200, bodyBase64: Buffer.from(JSON.stringify({ ...bot, state: "ended" })).toString("base64") }));
    await assert.rejects(
      attendeeTemplate.execute("delete_scheduled_bot", { botId: "bot_a" }, {
        config: config(),
        host: h.value,
        getState: async () => ({ provisionedAt: "2026-01-01T00:00:00Z" }),
      } as ConnectorRuntime),
      /Only a scheduled bot/,
    );
    assert.equal(h.calls.length, 1);
  });

  void it("rejects malformed IDs and external storage URLs before contacting a runner", () => {
    assert.throws(() => resolveAttendee({ ...config(), externalBucket: "" }), /External storage needs/);
    const bad = { ...config(), externalEndpoint: "https://key:secret@s3.example" };
    assert.throws(() => resolveAttendee({ ...config(), dbPort: "18080" }), /ports must be distinct/);
  });

  void it("requires start before API tools and reports missing services without an API call", async () => {
    const h = host((method) => {
      assert.equal(method, "exec.run");
      return { stdout: JSON.stringify({ state: "partial", runtime: "podman", services: "api:missing" }), exitCode: 0 };
    });
    const rt = {
      config: config(),
      host: h.value,
      getState: async () => null,
      setState: async () => {},
      setStatus: async () => {},
    } as unknown as ConnectorRuntime;
    await assert.rejects(attendeeTemplate.execute("list_bots", {}, rt), (error) => error instanceof ActionRequiredError && error.status === 409);
    const status = (await attendeeTemplate.execute("get_status", {}, rt)) as any;
    assert.equal(status.deployment.state, "partial");
    assert.equal(status.project.reachable, false);
    assert.equal(status.action, "Run attendee_start to provision this Attendee deployment");
    assert.deepEqual(
      h.calls.map((call) => call.method),
      ["exec.run"],
    );
  });

  void it("maps API failures without dumping a request body or secret", async () => {
    const h = host(() => ({ status: 400, bodyBase64: Buffer.from(JSON.stringify({ detail: "Invalid bot settings" })).toString("base64") }));
    await assert.rejects(
      attendeeRequest(h.value, "runner", 18080, "secret-token", { method: "POST", path: "/api/v1/bots", body: { secret: "not-in-error" } }),
      (error) => error instanceof AttendeeError && error.status === 400 && error.message === "Invalid bot settings",
    );
  });

  void it("checks managed scope before starting and returns no credentials", async () => {
    const cfg = { ...config(), storageMode: "managed", externalEndpoint: "", externalBucket: "", externalAccessKeyId: "", externalSecretAccessKey: "" };
    const h = host((method) => (method === "jobs.create" ? { id: "job-1" } : {}));
    h.value.recordingStorage.issue = async () => ({
      scopeId: "scope",
      endpoint: "https://console.example/apps/toolkit/recording-storage/scope",
      bucket: "attendee",
      region: "us-east-1",
      accessKeyId: "access",
      secretAccessKey: "secret",
      forcePathStyle: true,
    });
    const states: AttendeePollState[] = [];
    const rt = {
      config: cfg,
      host: h.value,
      getState: async () =>
        ({
          version: 1,
          bots: {},
          participants: { bot_old: { after: "2026-01-01T00:00:00Z" } },
          events: ["existing"],
          botCursor: null,
          health: "unknown",
        }) as AttendeePollState,
      setState: async (state: AttendeePollState) => states.push(structuredClone(state)),
      setStatus: async () => {},
    } as unknown as ConnectorRuntime;
    const result = (await attendeeTemplate.execute("start", {}, rt)) as any;
    assert.equal(result.jobId, "job-1");
    assert.ok(!JSON.stringify(result).includes("secret"));
    assert.equal(h.calls[0]?.method, "jobs.create");
    assert.ok(!h.calls[0]?.payload.command.includes("secret"));
    assert.equal(h.calls[0]?.payload.env.ATTENDEE_S3_ACCESS_KEY, "access");
    assert.deepEqual(states[0]?.participants.bot_old, { after: "2026-01-01T00:00:00Z" });
    assert.deepEqual(states[0]?.events, ["existing"]);
  });

  void it("returns opaque pagination cursors rather than authenticated next URLs", () => {
    const page = publicPage({ results: [{ id: "bot_a" }], next: "http://127.0.0.1:18080/api/v1/bots?cursor=opaque%2Btoken" }, publicBot);
    assert.equal(page.nextCursor, "opaque+token");
    assert.ok(!JSON.stringify(page).includes("127.0.0.1"));
    assert.equal(publicPage({ results: [], next: null }).nextCursor, null);
  });

  void it("requires a fresh instance rather than silently migrating recording storage", async () => {
    const cfg = config();
    assert.ok(!(attendeeTemplate.prepareConfig!(cfg) as Record<string, string>).managedEndpoint);
    await assert.rejects(
      attendeeTemplate.execute("start", {}, { config: { ...cfg, managedEndpoint: "https://old-scope" }, host: host().value } as unknown as ConnectorRuntime),
      /requires a new Attendee instance/,
    );
  });

  void it("uses Docker or Podman, with an isolated launcher and no exposed API binding", () => {
    assert.match(attendeeEnsureScript, /command -v docker/);
    assert.match(attendeeEnsureScript, /command -v podman/);
    assert.match(attendeeEnsureScript, /podman\/podman.sock/);
    assert.match(attendeeEnsureScript, /BOT_MAX_EXECUTION_SECONDS/);
    assert.match(attendeeEnsureScript, /bot_launcher_vm/);
    assert.doesNotMatch(attendeeEnsureScript, /0\.0\.0\.0/);
    assert.match(attendeeEnsureScript, /LAUNCHER_USER=root/);
    assert.match(attendeeEnsureScript, /--user \"\$LAUNCHER_USER\"/);
    assert.match(attendeeEnsureScript, /volume inspect/);
    assert.match(attendeeEnsureScript, /loopback port \$candidate is already in use/);
    assert.ok(attendeeStatusScript.includes("state=partial"));
    const env = deploymentEnv(resolveAttendee(config()));
    assert.equal(env.ATTENDEE_S3_BUCKET, "recordings");
    assert.ok(env.ATTENDEE_INIT_CODE?.includes("hashlib.sha256"));
    assert.ok(!env.ATTENDEE_INIT_CODE?.includes("secret"));
  });
});
