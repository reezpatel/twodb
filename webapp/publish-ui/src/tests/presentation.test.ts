import assert from "node:assert/strict";
import test from "node:test";
import { inspectConfig, sameConfig } from "../config.ts";
import { bytes, expiryLabel, normalizeHostname, rangeOf, sitePath, slugify, uploadLimits, withQuery } from "../presentation.ts";
import { DEFAULT_CONFIG, type ReleaseConfig } from "../types.ts";

test("configuration distinguishes errors from useful warnings", () => {
  const config: ReleaseConfig = { ...DEFAULT_CONFIG, redirects: [{ id: "1", source: "/a", destination: "/a", status: 308 }], rewrites: [{ id: "2", source: "/x", destination: "https://elsewhere.test/x" }], not_found: "/404.html" };
  const issues = inspectConfig(config, [{ path: "/index.html" }]);
  assert.ok(issues.some((issue) => issue.code === "redirect_loop"));
  assert.ok(issues.some((issue) => issue.code === "external_rewrite"));
  assert.ok(issues.some((issue) => issue.code === "missing_target" && issue.severity === "warning"));
  assert.equal(sameConfig(config, structuredClone(config)), true);
});

test("hostnames reject URLs, ports and wildcards", () => {
  assert.equal(normalizeHostname(" WWW.Example.COM. "), "www.example.com");
  for (const value of ["https://example.com", "example.com/path", "example.com:443", "*.example.com", "localhost"]) assert.throws(() => normalizeHostname(value));
});

test("site navigation retains only the explicit space and releases filters retain scope", () => {
  assert.equal(new URL(sitePath("/sites/site-one/releases/release-two", "space one", "channels"), "https://publish.local").searchParams.get("space"), "space one");
  assert.equal(sitePath("/sites/site-one/releases/release-two", "space-one"), "/sites/site-one?space=space-one");
  assert.equal(sitePath("/sites/site-one/releases/release-two", null, "settings"), "/sites/site-one/settings");
  assert.equal(withQuery("?space=space-one&status=ready", { status: "failed" }), "?space=space-one&status=failed");
  assert.equal(withQuery("?space=space-one&status=ready", { status: null }), "?space=space-one");
});

test("upload preflight reads the Rust limits view model and the temporary mock fallback", () => {
  assert.deepEqual(uploadLimits({ base_domain: "publish.example.com", limits: { sites: 10, files_per_release: 100, file_bytes: 1024, release_bytes: 4096, channels: 5, active_uploads: 2, workspace_bytes: 8192 } }), { maxFiles: 100, maxFileBytes: 1024, maxTotalBytes: 4096 });
  assert.deepEqual(uploadLimits({ max_files_per_deploy: 10, max_file_bytes: 100, max_deploy_bytes: 1000 }), { maxFiles: 10, maxFileBytes: 100, maxTotalBytes: 1000 });
  assert.equal(uploadLimits({ limits: { files_per_release: 100 } }), null);
  assert.equal(uploadLimits(undefined), null);
});

test("presentation helpers are stable around ranges and expiry", () => {
  assert.equal(bytes(0), "0 B");
  assert.equal(bytes(1024), "1.0 KB");
  assert.equal(slugify("  Northstar Docs! "), "northstar-docs");
  assert.equal(expiryLabel(null), "Permanent");
  assert.match(expiryLabel(Date.now() + 60_000), /^Expires/);
  assert.equal(rangeOf("24h", 86_400_000).from, 0);
});
