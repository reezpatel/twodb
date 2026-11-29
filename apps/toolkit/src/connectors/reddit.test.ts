import assert from "node:assert/strict";
import { test } from "node:test";
import { postFullname, redditTemplate } from "./reddit.js";
import type { ConnectorRuntime } from "./types.js";

const config = { clientId: "client", clientSecret: "secret", refreshToken: "refresh", username: "test_user" };
const runtime: ConnectorRuntime = {
  config,
  async getState() { return null; },
  async setState() {},
  async emit() {},
  log() {},
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function tokenResponse(): Response {
  return json({ access_token: "access", token_type: "bearer", expires_in: 3600 });
}

test("postFullname accepts ids, fullnames and post URLs", () => {
  assert.equal(postFullname("abc123"), "t3_abc123");
  assert.equal(postFullname("t3_abc123"), "t3_abc123");
  assert.equal(postFullname("https://www.reddit.com/r/test/comments/abc123/a_post/"), "t3_abc123");
  assert.throws(() => postFullname("https://example.com/not-a-post"), /postId/);
});

test("get_saved_posts filters comments and returns Reddit pagination cursors", async (t) => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url === "https://www.reddit.com/api/v1/access_token") return tokenResponse();
    if (url.startsWith("https://oauth.reddit.com/user/test_user/saved?")) {
      return json({ data: {
        after: "t3_next",
        before: null,
        children: [
          { kind: "t3", data: { id: "one", name: "t3_one", title: "Saved post", permalink: "/r/test/comments/one/saved_post/" } },
          { kind: "t1", data: { id: "comment", body: "A saved comment" } },
        ],
      } });
    }
    throw new Error(`unexpected fetch: ${url}`);
  });

  const output = await redditTemplate.execute("get_saved_posts", { limit: 50, after: "t3_previous" }, runtime) as any;
  assert.equal(output.posts.length, 1);
  assert.equal(output.posts[0].fullname, "t3_one");
  assert.equal(output.posts[0].permalink, "https://www.reddit.com/r/test/comments/one/saved_post/");
  assert.equal(output.after, "t3_next");
  assert.equal(output.limit, 50);

  const saved = new URL(calls[1]!.url);
  assert.equal(saved.searchParams.get("limit"), "50");
  assert.equal(saved.searchParams.get("after"), "t3_previous");
  assert.equal(saved.searchParams.get("raw_json"), "1");
  assert.equal(calls[1]!.init?.headers && (calls[1]!.init!.headers as Record<string, string>).authorization, "Bearer access");
});

test("get_saved_posts can discover the account and rejects invalid limits", async (t) => {
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = String(input);
    if (url === "https://www.reddit.com/api/v1/access_token") return tokenResponse();
    if (url === "https://oauth.reddit.com/api/v1/me") return json({ name: "discovered_user" });
    if (url.startsWith("https://oauth.reddit.com/user/discovered_user/saved?")) return json({ data: { children: [], after: null } });
    throw new Error(`unexpected fetch: ${url}`);
  });

  const output = await redditTemplate.execute("get_saved_posts", {}, { ...runtime, config: { ...config, username: "" } }) as any;
  assert.equal(output.username, "discovered_user");
  await assert.rejects(redditTemplate.execute("get_saved_posts", { limit: 101 }, runtime), /between 1 and 100/);
});

test("unsave_post posts the normalized fullname", async (t) => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url === "https://www.reddit.com/api/v1/access_token") return tokenResponse();
    if (url === "https://oauth.reddit.com/api/unsave") return new Response("", { status: 200 });
    throw new Error(`unexpected fetch: ${url}`);
  });

  const output = await redditTemplate.execute("unsave_post", { postId: "abc123" }, runtime) as any;
  assert.deepEqual(output, { success: true, postId: "abc123", fullname: "t3_abc123", saved: false });
  assert.equal(calls[1]!.init?.method, "POST");
  assert.equal(String(calls[1]!.init?.body), "id=t3_abc123");
});

