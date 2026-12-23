import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { allowShimInCsp, buildShim } from "./editor-http.js";

const cfg = { runner: "r", workspaceId: "w", spaceIds: [], prefix: "/p", port: 8443 };

test("shim hash is added to script-src and matches the inline body", () => {
  const shim = buildShim(cfg);
  const csp = "default-src 'self'; script-src 'self' 'unsafe-eval' blob: 'nonce-abc' 'sha256-xyz'; img-src 'self'";
  const out = allowShimInCsp(csp, shim);
  const body = shim.replace(/^<script[^>]*>/, "").replace(/<\/script>$/, "");
  assert.ok(out.csp.includes(`'sha256-${createHash("sha256").update(body).digest("base64")}'`));
  assert.equal(out.nonce, "abc");
  assert.ok(out.csp.includes("img-src 'self'"));
});

test("nonce does not change the hashed body", () => {
  const a = buildShim(cfg).replace(/^<script[^>]*>/, "");
  const b = buildShim(cfg, "n1").replace(/^<script[^>]*>/, "");
  assert.equal(a, b);
});
