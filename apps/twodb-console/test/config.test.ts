import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Effect, ConfigProvider } from "effect";
import { loadConfig } from "../src/config.js";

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
});
