import assert from "node:assert/strict";
import { test } from "node:test";
import { postFullname, redditTemplate } from "./reddit.js";
import { ActionRequiredError, type ConnectorHost, type ConnectorRuntime } from "./types.js";

const config = { browser: "bl1", profile: "reddit" };

/** A host whose Browserless instance answers run_script with `answer`; records the calls. */
function fakeHost(
  answer: unknown,
  opts: { enabled?: boolean; missing?: boolean; respond?: (command: string, params: Record<string, unknown>) => unknown } = {},
) {
  const calls: Array<{ id: string; command: string; params: Record<string, unknown> }> = [];
  const statuses: Array<[string, string | null | undefined]> = [];
  const host = {
    workspaceId: "w",
    instanceId: "i",
    async listInstances() {
      return opts.missing ? [] : [{ id: "bl1", name: "My Browser", enabled: opts.enabled !== false, status: "running" }];
    },
    async invokeInstance(id: string, command: string, params: Record<string, unknown>) {
      calls.push({ id, command, params });
      if (opts.respond) return opts.respond(command, params);
      return { result: { data: answer, type: "application/json" } };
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
    async setStatus(st, m) {
      statuses.push([st, m]);
    },
  };
  return { host, rt, calls, statuses };
}

test("postFullname accepts ids, fullnames and post URLs", () => {
  assert.equal(postFullname("abc123"), "t3_abc123");
  assert.equal(postFullname("t3_abc123"), "t3_abc123");
  assert.equal(postFullname("https://www.reddit.com/r/test/comments/abc123/a_post/"), "t3_abc123");
  assert.throws(() => postFullname("https://example.com/not-a-post"), /postId/);
});

test("get_saved_posts runs in the selected browser profile, drops comments and keeps the cursor", async () => {
  const { rt, calls } = fakeHost({
    state: "ok",
    me: "tester",
    after: "t3_next",
    before: null,
    children: [
      { kind: "t3", data: { id: "one", name: "t3_one", title: "Saved post", permalink: "/r/test/comments/one/saved_post/", score: 5 } },
      { kind: "t1", data: { id: "comment" } },
    ],
  });
  const out = (await redditTemplate.execute("get_saved_posts", { limit: 50, after: "t3_prev" }, rt)) as any;
  assert.equal(out.username, "tester");
  assert.equal(out.posts.length, 1);
  assert.equal(out.posts[0].fullname, "t3_one");
  assert.equal(out.posts[0].permalink, "https://www.reddit.com/r/test/comments/one/saved_post/");
  assert.equal(out.after, "t3_next");
  assert.equal(out.limit, 50);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.id, "bl1");
  assert.equal(calls[0]!.command, "run_script");
  assert.equal(calls[0]!.params.profile, "reddit");
  assert.deepEqual(JSON.parse(String(calls[0]!.params.context)), { op: "saved", limit: 50, after: "t3_prev" });
});

test("unsave_post sends the t3 fullname", async () => {
  const { rt, calls } = fakeHost({ state: "ok", me: "tester" });
  const out = (await redditTemplate.execute("unsave_post", { postId: "https://www.reddit.com/r/x/comments/abc123/y/" }, rt)) as any;
  assert.deepEqual(out, { success: true, postId: "abc123", fullname: "t3_abc123", saved: false });
  assert.deepEqual(JSON.parse(String(calls[0]!.params.context)), { op: "unsave", fullname: "t3_abc123" });
});

test("a logged-out browser raises ActionRequiredError with login instructions", async () => {
  const { rt } = fakeHost({ state: "logged_out" });
  await assert.rejects(redditTemplate.execute("get_saved_posts", {}, rt), (err: unknown) => {
    assert.ok(err instanceof ActionRequiredError);
    assert.equal((err as ActionRequiredError).status, 409);
    assert.match(err.message, /Not logged in/);
    assert.match(err.message, /start_login/);
    assert.match(err.message, /My Browser/);
    return true;
  });
});

test("a Reddit bot challenge is also action_required, not a generic error", async () => {
  const { rt } = fakeHost({ state: "blocked", detail: "Reddit - Prove your humanity" });
  await assert.rejects(
    redditTemplate.execute("unsave_post", { postId: "abc" }, rt),
    (err: unknown) => err instanceof ActionRequiredError && /challenging/.test(err.message),
  );
});

test("a transient Reddit error is a plain 502, not action_required", async () => {
  const { rt } = fakeHost({ state: "error", detail: "could not load reddit.com" });
  await assert.rejects(
    redditTemplate.execute("get_saved_posts", {}, rt),
    (err: unknown) => !(err instanceof ActionRequiredError) && (err as { status?: number }).status === 502,
  );
});

test("a deleted or disabled Browserless connector is reported clearly", async () => {
  await assert.rejects(redditTemplate.execute("get_saved_posts", {}, fakeHost({}, { missing: true }).rt), /no longer exists/);
  await assert.rejects(redditTemplate.execute("get_saved_posts", {}, fakeHost({}, { enabled: false }).rt), /disabled/);
});

test("healthCheck: ok when logged in, action_required when not; config-only check without a host", async () => {
  assert.deepEqual(await redditTemplate.healthCheck(config, fakeHost({ state: "ok", me: "tester" }).host), { status: "ok" });
  await assert.rejects(redditTemplate.healthCheck(config, fakeHost({ state: "logged_out" }).host), ActionRequiredError);
  assert.deepEqual(await redditTemplate.healthCheck(config), { status: "ok" });
  await assert.rejects(redditTemplate.healthCheck({ browser: "" }), /Browserless/);
});

test("fieldOptions lists Browserless instances", async () => {
  const { host } = fakeHost({});
  assert.deepEqual(await redditTemplate.fieldOptions!("browser", host), [{ value: "bl1", label: "My Browser" }]);
});

test("start_login starts a detached session in the profile and explains what to do", async () => {
  const { rt, calls } = fakeHost(null, {
    respond: () => ({ sessionId: "abc123abc123", tunnel: "ssh -N -L 3300:127.0.0.1:3300 u@h", debuggerUrl: "http://localhost:3300/debugger/?token=t" }),
  });
  const out = (await redditTemplate.execute("start_login", {}, rt)) as any;
  assert.equal(out.sessionId, "abc123abc123");
  assert.ok(out.debuggerUrl && out.tunnel && out.next.length === 3);
  assert.equal(calls[0]!.command, "start_session");
  assert.equal(calls[0]!.params.profile, "reddit");
  assert.equal(calls[0]!.params.ttlMinutes, 15);
  assert.match(String(calls[0]!.params.code), /reddit\.com\/login/);
});

test("check_login: waiting, logged in (clears action_required), timed out", async () => {
  const waiting = fakeHost(null, { respond: () => ({ running: true, result: null, pages: [] }) });
  assert.deepEqual(await redditTemplate.execute("check_login", { sessionId: "abc123abc123" }, waiting.rt), {
    done: false,
    message: "Still waiting for you to log in.",
  });
  assert.equal(waiting.statuses.length, 0);

  const ok = fakeHost(null, { respond: () => ({ running: false, result: { data: { loggedInAs: "tester" }, type: "application/json" }, pages: [] }) });
  assert.deepEqual(await redditTemplate.execute("check_login", { sessionId: "abc123abc123" }, ok.rt), { done: true, loggedIn: true, username: "tester" });
  assert.deepEqual(ok.statuses, [["ok", null]]);

  const late = fakeHost(null, { respond: () => ({ running: false, result: { data: { loggedInAs: null, timedOut: true } }, pages: [] }) });
  const res = (await redditTemplate.execute("check_login", { sessionId: "abc123abc123" }, late.rt)) as any;
  assert.equal(res.loggedIn, false);
  assert.match(res.message, /timed out/);
  assert.equal(late.statuses.length, 0);
});

test("cancel_login releases the profile through the browser connector", async () => {
  const { rt, calls } = fakeHost(null, { respond: () => ({ cancelled: true }) });
  assert.deepEqual(await redditTemplate.execute("cancel_login", {}, rt), { cancelled: true });
  assert.deepEqual(calls[0], { id: "bl1", command: "cancel_session", params: { profile: "reddit" } });
});
