import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const enabled = process.env.TWODB_PWA_TEST === "true";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("TwoDB Console installable/offline PWA", { skip: !enabled }, () => {
  it("passes real Chromium installability, offline, privacy, and update checks", { timeout: 90_000 }, async () => {
    assert.ok(process.env.CHROMIUM_PATH, "Set CHROMIUM_PATH to a local Chromium executable");
    const child = spawn(process.execPath, [path.join(root, "test/run-pwa-checks.mjs")], {
      cwd: root,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
      process.stdout.write(chunk);
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
      process.stderr.write(chunk);
    });
    const exitCode = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", resolve);
    });
    assert.equal(exitCode, 0, output);
    assert.match(output, /PWA verified at .*root worker/);
  });
});
