import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import { Effect, ConfigProvider } from "effect";
import { loadConfig, expandPreinstallSources } from "../src/config.js";

async function config(values: Record<string, string>) {
  return Effect.runPromise(loadConfig.pipe(Effect.withConfigProvider(ConfigProvider.fromMap(new Map(Object.entries(values))))));
}

describe("console local development configuration", () => {
  it("prefers its own port over the app-generic shared PORT", async () => {
    const result = await config({ DOMAIN: "localhost", PORT: "6401", TWODB_CONSOLE_PORT: "6422" });
    assert.equal(result.port, 6422);
    assert.equal(result.consoleUrl, "http://localhost:6422");
  });

  it("supports an explicit HTTPS LAN webapp origin", async () => {
    const result = await config({ DOMAIN: "localhost", CONSOLE_URL: "https://192.168.2.5:6522", TWODB_CONSOLE_PORT: "6422" });
    assert.equal(result.consoleUrl, "https://192.168.2.5:6522");
  });

  it("expands the default npm release set and treats an omitted version as latest", async () => {
    const result = await config({ DOMAIN: "localhost", PRE_INSTALL_PLUGIN: "default", NPM_REGISTRY: "https://registry.npmjs.org" });
    const plugins = (await fs.readFile(new URL("../../../tools/release-plugins.txt", import.meta.url), "utf8")).trim().split(/\r?\n/);
    assert.equal(plugins.length, 17);
    assert.deepEqual(
      result.preinstall,
      plugins.map((plugin) => `npm:@twodb/plugin-${plugin}`),
    );
    assert.equal(result.plugins.npmRegistry, "https://registry.npmjs.org");
    await assert.rejects(config({ DOMAIN: "localhost", PRE_INSTALL_PLUGIN: "default", NPM_REGISTRY: "https://npm.pkg.github.com" }), /requires NPM_REGISTRY/);
  });

  it("prefers bundled GHCR plugins and keeps an explicit npm-default alternative", async () => {
    const directory = await fs.mkdtemp("/tmp/twodb-bundled-config-");
    try {
      await fs.mkdir(`${directory}/dispatch`);
      await fs.mkdir(`${directory}/decode`);
      const bundled = await expandPreinstallSources("default", "https://npm.pkg.github.com", directory);
      assert.deepEqual(bundled, [`${directory}/decode`, `${directory}/dispatch`]);
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
    const sources = await expandPreinstallSources("npm-default", "https://registry.npmjs.org", "/missing");
    assert.equal(sources.length, 17);
    assert.ok(sources.every((source) => source.startsWith("npm:@twodb/plugin-")));
    await assert.rejects(expandPreinstallSources("npm-default", "https://npm.pkg.github.com", "/missing"), /requires NPM_REGISTRY/);
  });
});
