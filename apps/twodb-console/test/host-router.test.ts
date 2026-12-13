import { test } from "node:test";
import assert from "node:assert/strict";
import { createHostClassifier, hostOfUrl, normalizeHostHeader } from "../src/gateway/host-router.js";

const classify = createHostClassifier("https://twodb.unpatch.io");

const req = (host: string | undefined, url = "/", extra: Record<string, string> = {}) => ({ url, headers: host ? { host, ...extra } : extra });

test("the console host serves the console", () => {
  assert.deepEqual(classify(req("twodb.unpatch.io")), { kind: "console" });
  assert.deepEqual(classify(req("TWODB.Unpatch.IO:443", "/api/plugins")), { kind: "console" });
});

test("any other real host is public", () => {
  assert.deepEqual(classify(req("landing.acme.com")), { kind: "public", host: "landing.acme.com" });
  assert.deepEqual(classify(req("acme.pages.unpatch.io", "/pricing?ref=x")), { kind: "public", host: "acme.pages.unpatch.io" });
});

test("localhost, IPs and single-label hosts always reach the console", () => {
  for (const host of ["localhost", "localhost:6422", "127.0.0.1", "127.0.0.1:6422", "[::1]", "10.1.2.3", "twodb-control"])
    assert.deepEqual(classify(req(host)), { kind: "console" }, host);
});

test("x-forwarded-host wins over host, and a port or trailing dot is ignored", () => {
  assert.deepEqual(classify(req("twodb-control", "/", { "x-forwarded-host": "site.example.com" })), { kind: "public", host: "site.example.com" });
  assert.equal(normalizeHostHeader("Site.Example.COM.:8443"), "site.example.com");
  assert.equal(normalizeHostHeader("a.example.com, b.example.com"), "a.example.com");
  assert.equal(normalizeHostHeader(undefined), null);
});

test("the runner websocket path reaches the gateway on any host", () => {
  assert.deepEqual(classify(req("slayer.lan.nb", "/apps/dispatch/api/runner-ws")), { kind: "console" });
  assert.deepEqual(classify(req("slayer.lan.nb", "/apps/dispatch/api/runner-ws?x=1")), { kind: "console" });
  assert.deepEqual(classify(req("slayer.lan.nb", "/apps/dispatch/api/runners")), { kind: "public", host: "slayer.lan.nb" });
});

test("without a configured SITE_URL every real host is still public", () => {
  const unconfigured = createHostClassifier("");
  assert.deepEqual(unconfigured(req("anything.example.com")), { kind: "public", host: "anything.example.com" });
  assert.deepEqual(unconfigured(req("localhost")), { kind: "console" });
});

test("hostOfUrl only accepts http(s) origins", () => {
  assert.equal(hostOfUrl("https://twodb.unpatch.io/apps"), "twodb.unpatch.io");
  assert.equal(hostOfUrl("mailto:hello@twodb.dev"), null);
  assert.equal(hostOfUrl("nonsense"), null);
  assert.equal(hostOfUrl(undefined), null);
});
