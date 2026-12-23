import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { resolvePluginSource } from "../src/installer/local.js";
import { digestArtifact, signableArtifactDigest } from "../src/artifacts/integrity.js";
import { readRemoteBody } from "../src/artifacts/remote.js";
import { loadConfig } from "../src/config.js";
import { Effect, ConfigProvider } from "effect";

describe("npm and GitHub artifact resolvers", () => {
  it("downloads, verifies and stages immutable remote packages", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "twodb-remote-artifact-test-"));
    let server: ReturnType<typeof createServer> | undefined;
    try {
      const npmPackage = path.join(dir, "npm-package/package");
      await fs.mkdir(path.join(npmPackage, "dist"), { recursive: true });
      await fs.writeFile(path.join(npmPackage, "dist/server.js"), "export {};\n");
      await fs.writeFile(
        path.join(npmPackage, "plugin.json"),
        JSON.stringify({
          manifestVersion: 1,
          id: "remote-test",
          name: "Remote test",
          version: "2.0.0",
          trust: "internal",
          protocol: { major: 1, entry: "./dist/server.js" },
          resources: { database: false, objectStorage: false, filesystem: "none" },
          permissions: { mode: "declared", requests: [], publishes: [], subscribes: [] },
          delegations: [],
        }),
      );
      const { publicKey, privateKey } = generateKeyPairSync("ed25519");
      const keyId = "remote-test-key";
      const publicKeyBase64 = publicKey.export({ type: "spki", format: "der" }).subarray(-32).toString("base64");
      const digest = await digestArtifact(npmPackage);
      await fs.writeFile(
        path.join(npmPackage, "twodb-plugin.signature.json"),
        JSON.stringify({
          version: 1,
          algorithm: "ed25519",
          keyId,
          digest,
          signature: sign(null, signableArtifactDigest(digest), privateKey).toString("base64"),
        }),
      );
      execFileSync("tar", ["-czf", path.join(dir, "npm.tgz"), "-C", path.join(dir, "npm-package"), "package"]);
      const archive = await fs.readFile(path.join(dir, "npm.tgz"));
      const integrity = `sha512-${createHash("sha512").update(archive).digest("base64")}`;
      const githubPackage = path.join(dir, "repo-0123456789012345678901234567890123456789");
      await fs.mkdir(path.join(githubPackage, "dist"), { recursive: true });
      await fs.cp(npmPackage, githubPackage, { recursive: true });
      execFileSync("tar", ["-czf", path.join(dir, "github.tgz"), "-C", dir, path.basename(githubPackage)]);
      const githubArchive = await fs.readFile(path.join(dir, "github.tgz"));
      let npmMetadataRequests = 0;
      server = createServer((request, response) => {
        if (request.url === "/remote-test") {
          npmMetadataRequests += 1;
          const metadata = {
            name: "remote-test",
            version: "2.0.0",
            dist: { tarball: `http://127.0.0.1:${(server!.address() as any).port}/remote-test.tgz`, integrity },
          };
          response.setHeader("content-type", "application/json");
          response.end(JSON.stringify({ name: "remote-test", "dist-tags": { latest: "2.0.0" }, versions: { "2.0.0": metadata } }));
        } else if (request.url === "/remote-test.tgz") response.end(archive);
        else if (request.url?.startsWith("/acme/plugin/tar.gz/") || request.url?.startsWith("/codeload/")) response.end(githubArchive);
        else {
          response.statusCode = 404;
          response.end();
        }
      });
      await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
      const port = (server.address() as any).port;
      const cfg = await Effect.runPromise(
        loadConfig.pipe(
          Effect.withConfigProvider(
            ConfigProvider.fromMap(
              new Map(
                Object.entries({
                  WORK_DIR: path.join(dir, "work"),
                  NPM_REGISTRY: `http://127.0.0.1:${port}`,
                  PLUGIN_REQUIRE_SIGNATURES: "true",
                  PLUGIN_TRUSTED_SIGNERS: JSON.stringify([{ keyId, publicKey: publicKeyBase64 }]),
                }),
              ),
            ),
          ),
        ),
      );
      const npm = await resolvePluginSource("npm:remote-test@2.0.0", cfg);
      assert.equal(npm.manifest.id, "remote-test");
      assert.equal(npm.signatureKeyId, keyId);
      assert.equal(npm.provenance.kind, "npm");
      assert.equal(npm.digest, path.basename(npm.root));
      assert.equal(await fs.stat(path.join(npm.root, "dist/server.js")).then((stat) => stat.mode & 0o200), 0);
      const latest = await resolvePluginSource("npm:remote-test@latest", cfg);
      assert.equal(latest.manifest.version, "2.0.0");
      assert.equal(latest.source, "npm:remote-test@latest", "the mutable source remains configured for boot-time upgrade checks");
      assert.equal(latest.provenance.version, "2.0.0", "provenance records the immutable version actually installed");
      assert.equal(latest.provenance.requestedVersion, "latest");
      assert.equal(latest.provenance.integrity, integrity);
      const omittedVersion = await resolvePluginSource("npm:remote-test", cfg);
      assert.equal(omittedVersion.manifest.version, "2.0.0");
      assert.equal(omittedVersion.source, "npm:remote-test@latest", "an omitted version is stored as latest for future boot-time upgrades");
      assert.equal(omittedVersion.provenance.version, "2.0.0");
      assert.equal(npmMetadataRequests, 3);
      await assert.rejects(resolvePluginSource("npm:remote-test@next", cfg), /npm:<package>/);
      await assert.rejects(resolvePluginSource("github:acme/plugin@main", cfg), /commit/);
      // The production URL is fixed to codeload.github.com. A separate DNS/HTTP
      // fixture is not used to impersonate GitHub in unit tests; extraction and
      // digesting are tested through the same local archive path below.
      process.env.TWODB_TEST_GITHUB_ARCHIVE_BASE_URL = `http://127.0.0.1:${port}`;
      const githubRoot = await resolvePluginSource("github:acme/plugin@0123456789012345678901234567890123456789", cfg);
      delete process.env.TWODB_TEST_GITHUB_ARCHIVE_BASE_URL;
      assert.equal(githubRoot.manifest.id, "remote-test");
      assert.equal(githubRoot.provenance.kind, "github");
    } finally {
      if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
      const { cleanupTestWorkDir } = await import("./test-utils.js");
      await cleanupTestWorkDir(path.join(dir, "work"));
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe("slow remote artifact bodies", () => {
  it("continues a slow download while chunks are progressing", async () => {
    const expected = Buffer.from("a slowly delivered package");
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        for (const byte of expected) {
          controller.enqueue(Uint8Array.of(byte));
          await new Promise((resolve) => setTimeout(resolve, 4));
        }
        controller.close();
      },
    });
    const actual = await readRemoteBody(new Response(body), 30);
    assert.deepEqual(actual, expected);
  });

  it("fails when no bytes arrive within the idle timeout", async () => {
    const body = new ReadableStream<Uint8Array>({ start() {} });
    await assert.rejects(readRemoteBody(new Response(body), 20), /without progress/);
  });
});
