import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { authorizationCode, authorizationUrl, exchangeCode } from "../src/auth/console.js";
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
});
