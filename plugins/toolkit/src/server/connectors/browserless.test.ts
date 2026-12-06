import assert from "node:assert/strict";
import { test } from "node:test";
import { browserlessTemplate } from "./browserless.js";
import type { ConnectorHost, ConnectorRuntime, InstanceStatus } from "./types.js";

interface ExecCall {
  runnerId: string;
  command: string;
  env: Record<string, string>;
}

function fakeRuntime(config: Record<string, string>, respond: (c: ExecCall) => { exitCode?: number; stdout?: string; stderr?: string } | number) {
  const execs: ExecCall[] = [];
  const statuses: Array<[InstanceStatus, string | null | undefined]> = [];
  const host = {
    workspaceId: "w",
    instanceId: "i",
    async bridge(target: string, method: string, payload: unknown) {
      assert.equal(target, "dispatch");
      if (method === "runners.list")
        return [
          { name: "home", status: "online", kind: "host" },
          { name: "old", status: "offline", kind: "host" },
          { name: "vmh", status: "online", kind: "microvm-host" },
        ];
      assert.equal(method, "exec.run");
      const call = payload as ExecCall;
      execs.push(call);
      const r = respond(call);
      if (typeof r === "number") throw Object.assign(new Error("nope"), { code: r === 404 ? "runner_offline" : "dispatch_error" });
      return { exitCode: r.exitCode ?? 0, stdout: r.stdout ?? "", stderr: r.stderr ?? "", durationMs: 1 };
    },
  } as unknown as ConnectorHost;
  const rt: ConnectorRuntime = {
    config,
    host,
    async getState() {
      return null;
    },
    async setState() {},
    async emit() {},
    log() {},
    async setStatus(s, m) {
      statuses.push([s, m]);
    },
  };
  return { rt, host, execs, statuses };
}

let base: Record<string, string>;
test.before(async () => {
  base = (await browserlessTemplate.prepareConfig!({ runner: "home" })) as Record<string, string>;
});

test("prepareConfig generates token, key and defaults once and keeps existing values", async () => {
  assert.match(base.token!, /^[0-9a-f]{32}$/);
  assert.match(base.instanceKey!, /^[0-9a-f]{8}$/);
  assert.equal(base.port, "3300");
  const again = (await browserlessTemplate.prepareConfig!({ ...base, port: "3400" })) as Record<string, string>;
  assert.equal(again.token, base.token);
  assert.equal(again.instanceKey, base.instanceKey);
  assert.equal(again.port, "3400");
});

test("fieldOptions lists every online runner, microvm hosts included, and skips offline ones", async () => {
  const { host } = fakeRuntime(base, () => ({}));
  assert.deepEqual(await browserlessTemplate.fieldOptions!("runner", host), [
    { value: "home", label: "home" },
    { value: "vmh", label: "vmh" },
  ]);
});

test("healthCheck starts the container through the runner and reports running; secrets only travel in env", async () => {
  const { host, execs } = fakeRuntime(base, () => ({ stdout: "OK\n" }));
  assert.deepEqual(await browserlessTemplate.healthCheck(base, host), { status: "running" });
  assert.equal(execs.length, 1);
  assert.equal(execs[0]!.runnerId, "home");
  assert.equal(execs[0]!.env.TOKEN, base.token);
  assert.ok(!execs[0]!.command.includes(base.token!), "token must not be in the command text");
  assert.match(execs[0]!.command, /127\.0\.0\.1:\$BL_PORT:3000/);
  assert.match(execs[0]!.command, /twodb\/browserless/);
  assert.equal(execs[0]!.env.BL_NAME, `twodb-browserless-${base.instanceKey}`);
});

test("healthCheck surfaces docker problems from the runner", async () => {
  const { host } = fakeRuntime(base, () => ({ exitCode: 3, stdout: "ERR docker is not installed on this runner\n" }));
  await assert.rejects(browserlessTemplate.healthCheck(base, host), /docker is not installed/);
  const offline = fakeRuntime(base, () => 404);
  await assert.rejects(browserlessTemplate.healthCheck(base, offline.host), /runner "home" is offline/);
});

test("healthCheck validates config without a host", async () => {
  assert.deepEqual(await browserlessTemplate.healthCheck(base), { status: "ok" });
  await assert.rejects(browserlessTemplate.healthCheck({ ...base, port: "80" }), /port/);
  await assert.rejects(browserlessTemplate.healthCheck({ ...base, concurrent: "0" }), /concurrent/);
  await assert.rejects(browserlessTemplate.healthCheck({ ...base, image: "bad image;rm" }), /image/);
  await assert.rejects(browserlessTemplate.healthCheck({ ...base, runner: "" }), /runner/);
});

test("start / stop / status set the instance status", async () => {
  const a = fakeRuntime(base, () => ({ stdout: "OK\n" }));
  assert.equal(((await browserlessTemplate.execute("start", {}, a.rt)) as any).state, "running");
  assert.deepEqual(a.statuses.at(-1), ["running", null]);

  const b = fakeRuntime(base, () => ({ stdout: "exited\n" }));
  assert.equal(((await browserlessTemplate.execute("stop", {}, b.rt)) as any).state, "exited");
  assert.deepEqual(b.statuses.at(-1), ["stopped", null]);

  const c = fakeRuntime(base, (call) => ({ stdout: call.command.includes("json/version") ? '{"Browser":"Chrome/159"}' : "running\n" }));
  const st = (await browserlessTemplate.execute("status", {}, c.rt)) as any;
  assert.equal(st.state, "running");
  assert.equal(st.version, "Chrome/159");
  assert.deepEqual(c.statuses.at(-1), ["running", null]);

  const d = fakeRuntime(base, () => ({ stdout: "missing\n" }));
  await browserlessTemplate.execute("status", {}, d.rt);
  assert.deepEqual(d.statuses.at(-1), ["stopped", "container is missing"]);
});

test("run_script posts code to /function in the profile and decodes the JSON answer", async () => {
  const { rt, execs } = fakeRuntime(base, (call) =>
    call.command.includes("/function") ? { stdout: '{"data":{"hello":"world"},"type":"application/json"}\n200' } : { stdout: "OK\n" },
  );
  const out = (await browserlessTemplate.execute("run_script", { code: "export default async()=>({})", profile: "reddit", context: '{"a":1}' }, rt)) as any;
  assert.deepEqual(out.result, { data: { hello: "world" }, type: "application/json" });
  const call = execs.find((e) => e.command.includes("/function"))!;
  assert.equal(JSON.parse(call.env.BL_BODY!).context.a, 1);
  const launch = JSON.parse(decodeURIComponent(call.env.BL_LAUNCH!));
  assert.deepEqual(launch.args[0], "--user-data-dir=/profile/reddit");
  assert.equal(launch.stealth, true);
  assert.equal(launch.headless, false);
  assert.ok(!call.command.includes(base.token!));
});

test("run_script maps Browserless failures", async () => {
  const fail = (http: number, body: string) =>
    fakeRuntime(base, (c) => (c.command.includes("/function") ? { stdout: `${body}\n${http}` } : { stdout: "OK\n" }));
  await assert.rejects(browserlessTemplate.execute("run_script", { code: "x" }, fail(500, '{"error":"boom"}').rt), /script failed: boom/);
  await assert.rejects(browserlessTemplate.execute("run_script", { code: "x" }, fail(429, "full").rt), (e: any) => e.status === 429);
  await assert.rejects(browserlessTemplate.execute("run_script", { code: "x", profile: "../etc" }, fail(200, "{}").rt), /profile/);
  await assert.rejects(browserlessTemplate.execute("run_script", { code: " " }, fail(200, "{}").rt), /code is required/);
});

test("run_script calls on one profile are serialised, different profiles are not", async () => {
  let active = 0,
    peak = 0;
  const slow = (c: ExecCall) => ({ stdout: c.command.includes("/function") ? '{"ok":1}\n200' : "OK\n" });
  const mk = () => {
    const f = fakeRuntime(base, slow);
    const orig = f.host.bridge.bind(f.host);
    (f.host as any).bridge = async (t: string, m: string, payload: unknown) => {
      const isFn = m === "exec.run" && (payload as ExecCall).command.includes("/function");
      if (isFn) {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 30));
      }
      const r = await orig(t, m, payload);
      if (isFn) active--;
      return r;
    };
    return f;
  };
  const f = mk();
  await Promise.all([1, 2, 3].map(() => browserlessTemplate.execute("run_script", { code: "x", profile: "p1" }, f.rt)));
  assert.equal(peak, 1, "same profile must run one at a time");
  peak = 0;
  await Promise.all(["a", "b", "c"].map((p) => browserlessTemplate.execute("run_script", { code: "x", profile: p }, f.rt)));
  assert.ok(peak > 1, "different profiles may overlap");
});

test("login_info gives the debugger url and launch options for the profile", async () => {
  const { rt } = fakeRuntime(base, () => ({}));
  const info = (await browserlessTemplate.execute("login_info", { profile: "reddit" }, rt)) as any;
  assert.match(info.debuggerUrl, new RegExp(`localhost:3300/debugger/\\?token=${base.token}`));
  assert.equal(info.launch.args[0], "--user-data-dir=/profile/reddit");
  assert.ok(info.steps.length >= 5);
});

test("start_session returns right away with the debugger details; busy profiles are refused", async () => {
  let busy = false;
  const { rt, execs } = fakeRuntime(base, (c) => (c.command.includes("nohup") ? { stdout: busy ? "BUSY abc123abc123\n" : "STARTED\n" } : { stdout: "OK\n" }));
  const out = (await browserlessTemplate.execute(
    "start_session",
    { code: "export default async()=>({})", profile: "reddit", ttlMinutes: 99, context: '{"a":1}' },
    rt,
  )) as any;
  assert.match(out.sessionId, /^[0-9a-f]{12}$/);
  assert.equal(out.expiresInMinutes, 15, "ttl is capped at 15 minutes");
  assert.match(out.debuggerUrl, new RegExp(`localhost:3300/debugger/\\?token=${base.token}`));
  assert.match(out.tunnel, /ssh -N -L 3300:127\.0\.0\.1:3300/);
  const start = execs.find((e) => e.command.includes("nohup"))!;
  assert.equal(start.env.BL_PROFILE, "reddit");
  assert.equal(JSON.parse(start.env.BL_BODY!).context.a, 1);
  assert.equal(start.env.BL_TTL, "900");
  assert.ok(!start.command.includes(base.token!));

  busy = true;
  await assert.rejects(
    browserlessTemplate.execute("start_session", { code: "x", profile: "reddit" }, rt),
    (e: any) => e.status === 409 && /already running/.test(e.message),
  );
});

test("session_status decodes running and finished sessions and rejects bad ids", async () => {
  const run = fakeRuntime(base, () => ({
    stdout: 'RUNNING\n[{"type":"page","title":"Log in","url":"https://www.reddit.com/login"},{"type":"background_page","title":"x","url":"y"}]',
  }));
  assert.deepEqual(await browserlessTemplate.execute("session_status", { sessionId: "0123456789ab" }, run.rt), {
    running: true,
    result: null,
    pages: [{ title: "Log in", url: "https://www.reddit.com/login" }],
  });

  const done = fakeRuntime(base, () => ({ stdout: 'DONE\n{"data":{"loggedInAs":"me"},"type":"application/json"}\n200' }));
  assert.deepEqual(await browserlessTemplate.execute("session_status", { sessionId: "0123456789ab" }, done.rt), {
    running: false,
    result: { data: { loggedInAs: "me" }, type: "application/json" },
    pages: [],
  });

  const gone = fakeRuntime(base, () => ({ stdout: "UNKNOWN\n" }));
  await assert.rejects(browserlessTemplate.execute("session_status", { sessionId: "0123456789ab" }, gone.rt), (e: any) => e.status === 404);
  await assert.rejects(browserlessTemplate.execute("session_status", { sessionId: "../../etc" }, run.rt), /invalid session id/);
});

test("cancel_session kills the profile's browser and clears stale Chrome locks", async () => {
  const { rt, execs } = fakeRuntime(base, () => ({ stdout: "CANCELLED\n" }));
  assert.deepEqual(await browserlessTemplate.execute("cancel_session", { profile: "reddit" }, rt), { cancelled: true });
  const c = execs.at(-1)!;
  assert.equal(c.env.BL_PROFILE, "reddit");
  assert.match(c.command, /\/kill\//);
  assert.match(c.command, /SingletonLock|Singleton"Lock/);
  await assert.rejects(browserlessTemplate.execute("cancel_session", { profile: "a b" }, rt), /profile/);
});
