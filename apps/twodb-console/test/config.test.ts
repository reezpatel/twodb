import { readFile } from "node:fs/promises";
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

  it("takes an explicit source list and rejects the removed default/npm-default keywords", async () => {
    const result = await config({ DOMAIN: "localhost", PRE_INSTALL_PLUGIN: "oci:ghcr.io/o/twodb-plugin-decode, oci:ghcr.io/o/twodb-plugin-decode,npm:@o/plugin-x" });
    assert.deepEqual(result.preinstall, ["oci:ghcr.io/o/twodb-plugin-decode", "npm:@o/plugin-x"]);
    assert.deepEqual((await config({ DOMAIN: "localhost" })).preinstall, []);
    await assert.rejects(config({ DOMAIN: "localhost", PRE_INSTALL_PLUGIN: "default" }), /no longer supports/);
    assert.throws(() => expandPreinstallSources("npm-default"), /no longer supports/);
  });
});

it("maps only the generic public-client consent page", async () => {
  const source = await readFile(new URL("../webapp/src/main.tsx", import.meta.url), "utf8");
  assert.ok(source.includes('"/authorize") return <ExtensionAuthorize'));
  assert.ok(!source.includes('"/authorize/inkeep"'));
});
