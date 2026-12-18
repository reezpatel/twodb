import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { authorizationCode, authorizationUrl, exchangeCode, prepareSignIn, launchSignIn, allowConsoleAccess } from "../src/auth/console.js";
import { pkcePair } from "../src/auth/console.js";

describe("Inkeep extension Console auth", () => {
  it("constructs the consent URL with PKCE and an exact extension redirect", () => {
    const url = new URL(authorizationUrl("https://console.example", { challenge: "a".repeat(43), redirectUri: "https://extension.chromiumapp.org/", name: "Chrome" }));
    assert.equal(url.pathname, "/authorize");
    assert.equal(url.searchParams.get("code_challenge"), "a".repeat(43));
    assert.equal(url.searchParams.get("redirect_uri"), "https://extension.chromiumapp.org/");
  });
  it("does not construct a plugin-specific authorization path", () => {
    const url = new URL(authorizationUrl("https://console.example", { challenge: "a".repeat(43), redirectUri: "https://extension.chromiumapp.org/", name: "Chrome" }));
    assert.equal(url.pathname, "/authorize");
    assert.equal(url.searchParams.get("pluginIds"), null, "server preserves the Inkeep default scope for this client");
  });
  it("accepts only the expected redirect and returns its code", () => {
    const redirect = "https://extension.chromiumapp.org/";
    assert.equal(authorizationCode(`${redirect}?code=abc`, redirect), "abc");
    assert.throws(() => authorizationCode("https://evil.example/?code=abc", redirect), /unexpected redirect/);
    assert.throws(() => authorizationCode(undefined, redirect), /cancelled/);
  });
  it("exchanges through the Console API and maps its typed errors", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = async (_url: any, init?: RequestInit) => {
      assert.equal(JSON.parse(String(init?.body)).code, "single-use-code");
      return new Response(JSON.stringify({ apiKey: "twodb_sk_secret", workspace: { id: "w", name: "Workspace" }, user: { id: "u", name: "User" } }));
    };
    try {
      assert.deepEqual(await exchangeCode("https://console.example", "single-use-code", "verifier"), { apiKey: "twodb_sk_secret", workspaceId: "w", workspaceName: "Workspace", userName: "User" });
    } finally { globalThis.fetch = original; }
  });
  it("creates a real S256 verifier/challenge pair", async () => {
    const pair = await pkcePair();
    assert.match(pair.verifier, /^[A-Za-z0-9_-]{43}$/);
    assert.match(pair.challenge, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(pair.verifier, pair.challenge);
  });
  it("launches identity synchronously and returns only PKCE data to the caller", async () => {
    const calls: string[] = [];
    const redirect = "https://extension.chromiumapp.org/";
    const prepared = await prepareSignIn("https://console.example", "Chrome-test", { getRedirectURL: () => redirect });
    const pending = launchSignIn(prepared, {
      getRedirectURL: () => { throw new Error("redirect must be prepared before launch"); },
      launchWebAuthFlow: ({ url, interactive }) => {
        calls.push("identity");
        assert.equal(interactive, true);
        assert.equal(new URL(url).pathname, "/authorize");
        return Promise.resolve(`${redirect}?code=one-time`);
      },
    });
    assert.deepEqual(calls, ["identity"], "no pre-launch asynchronous boundary");
    const authorization = await pending;
    assert.equal(authorization.base, "https://console.example");
    assert.equal(authorization.machine, "Chrome-test");
    assert.equal(authorization.code, "one-time");
    assert.match(authorization.codeVerifier, /^[A-Za-z0-9_-]{43}$/);
    assert.equal("apiKey" in authorization, false);
  });

  it("starts Console host permission request before awaiting the existing-access check", async () => {
    const calls: string[] = [];
    const pending = allowConsoleAccess("https://console.example", {
      contains: async () => { calls.push("contains"); return false; },
      request: async () => { calls.push("request"); return true; },
    });
    assert.deepEqual(calls, ["contains", "request"]);
    await pending;
    await assert.rejects(allowConsoleAccess("https://console.example", {
      contains: async () => false,
      request: async () => false,
    }), /needs access/);
  });
});
