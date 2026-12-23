import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as path from "node:path";

const fixture = path.resolve(import.meta.dirname, "../dist/fixtures/bootstrap-child.js");

describe("plugin bootstrap", () => {
  it("reads a full bootstrap payload from the owner-only runtime file", async () => {
    const bootstrapFile = path.resolve("/tmp/twodb-bootstrap-test.json");
    await (
      await import("node:fs/promises")
    ).writeFile(
      bootstrapFile,
      JSON.stringify({
        protocolVersion: 1,
        pluginId: "demo",
        version: "1.0.0",
        installationId: "i",
        generation: 1,
        token: "test-token",
        socketPath: "/tmp/plugin.sock",
        hostSocketPath: "/tmp/host.sock",
        dataDir: "/tmp/d",
        tempDir: "/tmp/t",
      }),
      { mode: 0o600 },
    );
    const child = spawn(process.execPath, [fixture], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, TWODB_PLUGIN_BOOTSTRAP_FILE: bootstrapFile },
    });
    let stdout = "";
    let stderr = "";
    child.stdout!.on("data", (c) => (stdout += c));
    child.stderr!.on("data", (c) => (stderr += c));
    const exit = await new Promise<number>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code) => resolve(code ?? 1));
    });
    assert.equal(exit, 0, stderr);
    assert.equal(JSON.parse(stdout).pluginId, "demo");
    await (await import("node:fs/promises")).rm(bootstrapFile, { force: true });
  });
});
