import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { generateKeyPairSync, sign, createPublicKey } from "node:crypto";
import { resolvePluginSource, safePackagePath } from "../src/installer/local.js";
import { signableArtifactDigest, digestArtifact } from "../src/artifacts/integrity.js";
import { parseRemoteSource } from "../src/artifacts/remote.js";
import { loadConfig } from "../src/config.js";
import { Effect } from "effect";

const manifest = {
  manifestVersion: 1,
  id: "artifact-test",
  name: "Artifact test",
  version: "1.0.0",
  trust: "internal",
  protocol: { major: 1, entry: "./dist/server.js" },
  ui: { entry: "./dist/ui.js", route: "/artifact-test", icon: "./assets/icon.svg" },
  resources: { database: false, objectStorage: false, filesystem: "none" },
  permissions: { mode: "declared", requests: [], publishes: [], subscribes: [] },
  delegations: [],
};

async function config(workDir: string, signers: unknown[] = [], requireSignatures = false) {
  return Effect.runPromise(
    loadConfig.pipe(
      Effect.withConfigProvider(
        (await import("effect/ConfigProvider")).fromMap(
          new Map(
            Object.entries({
              WORK_DIR: workDir,
              AUTH_SECRET: "artifact-test-only",
              PLUGIN_TRUSTED_SIGNERS: JSON.stringify(signers),
              PLUGIN_REQUIRE_SIGNATURES: String(requireSignatures),
            }),
          ),
        ),
      ),
    ),
  );
}

describe("signed immutable plugin artifacts", () => {
  it("stages complete packages and rejects modification", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "twodb-plugin-artifact-"));
    let cfg: any;
    try {
      const source = path.join(dir, "source");
      await fs.mkdir(path.join(source, "dist"), { recursive: true });
      await fs.mkdir(path.join(source, "assets"));
      await fs.writeFile(path.join(source, "dist/server.js"), "export {};\n");
      await fs.writeFile(path.join(source, "dist/ui.js"), "export default {};\n");
      await fs.writeFile(path.join(source, "assets/icon.svg"), '<svg xmlns="http://www.w3.org/2000/svg"/>');
      await fs.writeFile(path.join(source, "plugin.json"), JSON.stringify(manifest));
      cfg = await config(path.join(os.tmpdir(), `twodb-artifact-work-${crypto.randomUUID()}`));
      const resolved = await resolvePluginSource(source, cfg);
      assert.ok(resolved.root.startsWith(path.join(cfg.workDir, "artifacts")));
      assert.equal(resolved.entry, path.join(resolved.root, "dist/server.js"));
      await assert.rejects(fs.writeFile(path.join(resolved.root, "dist/ui.js"), "tampered"));
      await fs.writeFile(path.join(source, "dist/ui.js"), "export default { changed: true };\n");
      const upgraded = await resolvePluginSource(source, cfg);
      assert.notEqual(upgraded.digest, resolved.digest);
      assert.notEqual(upgraded.root, resolved.root);
    } finally {
      const { cleanupTestWorkDir } = await import("./test-utils.js");
      if (cfg) await cleanupTestWorkDir(cfg.workDir);
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("verifies a real Ed25519 signature and rejects altered content", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "twodb-plugin-artifact-"));
    let cfg: any;
    try {
      const { publicKey, privateKey } = generateKeyPairSync("ed25519");
      const encodedKey = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64");
      await fs.mkdir(path.join(dir, "dist"), { recursive: true });
      await fs.writeFile(path.join(dir, "dist/server.js"), "export {};\n");
      await fs.writeFile(path.join(dir, "plugin.json"), JSON.stringify({ ...manifest, ui: undefined }));
      const digest = await digestArtifact(dir);
      const signature = sign(null, signableArtifactDigest(digest), privateKey).toString("base64");
      await fs.writeFile(
        path.join(dir, "twodb-plugin.signature.json"),
        JSON.stringify({ version: 1, algorithm: "ed25519", keyId: "release-2026", digest, signature }),
      );
      cfg = await config(path.join(os.tmpdir(), `twodb-artifact-work-${crypto.randomUUID()}`), [{ keyId: "release-2026", publicKey: encodedKey }], true);
      const resolved = await resolvePluginSource(dir, cfg);
      assert.equal(resolved.signatureKeyId, "release-2026");
      await fs.writeFile(path.join(dir, "dist/server.js"), "export const changed = true;\n");
      await assert.rejects(resolvePluginSource(dir, cfg), /signature|trusted|detached/i);
      await assert.rejects(
        resolvePluginSource(dir, await config(path.join(os.tmpdir(), `twodb-artifact-other-${crypto.randomUUID()}`), [], true)),
        /required|trusted|detached/i,
      );
    } finally {
      const { cleanupTestWorkDir } = await import("./test-utils.js");
      if (cfg) await cleanupTestWorkDir(cfg.workDir);
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("rejects traversal, symlink escapes, mutable npm ranges and GitHub branches", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "twodb-plugin-artifact-"));
    const outside = path.join(dir, "outside.js");
    const root = path.join(dir, "package");
    try {
      await fs.mkdir(root);
      await fs.writeFile(outside, "export {};\n");
      await assert.rejects(safePackagePath(root, "../outside.js"), /escapes package/);
      await fs.symlink(outside, path.join(root, "server.js"));
      await assert.rejects(safePackagePath(root, "./server.js"), /symlink escapes package/);
      assert.equal(parseRemoteSource("npm:@twodb/example@1.2.3").version, "1.2.3");
      assert.deepEqual(parseRemoteSource("npm:example"), {
        kind: "npm",
        canonical: "npm:example@latest",
        name: "example",
        version: "latest",
      });
      assert.deepEqual(parseRemoteSource("npm:example@latest"), {
        kind: "npm",
        canonical: "npm:example@latest",
        name: "example",
        version: "latest",
      });
      assert.deepEqual(parseRemoteSource("oci:ghcr.io/reezpatel/twodb-plugin-decode"), {
        kind: "oci",
        canonical: "oci:ghcr.io/reezpatel/twodb-plugin-decode",
        repository: "reezpatel/twodb-plugin-decode",
        tag: "latest",
      });
      assert.equal(parseRemoteSource("oci:ghcr.io/reezpatel/twodb-plugin-decode:1.0.30").tag, "1.0.30");
      assert.throws(() => parseRemoteSource("oci:docker.io/x/y"), /oci:ghcr.io/);
      assert.throws(() => parseRemoteSource("npm:example@^1.2.3"), /npm:<package>/);
      assert.throws(() => parseRemoteSource("github:twodb/example@main"), /commit/);
      assert.equal(parseRemoteSource("github:twodb/example@0123456789012345678901234567890123456789").kind, "github");
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
