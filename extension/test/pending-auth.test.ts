import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getPendingAuthorization, setPendingAuthorization } from "../src/storage.js";

describe("pending Console authorization storage", () => {
  it("keeps a grant across reads and removes it after completion or cancellation", async () => {
    const values = new Map<string, unknown>();
    const previous = globalThis.chrome;
    Object.assign(globalThis, { chrome: { storage: { local: {
      get: async (key: string) => ({ [key]: values.get(key) }),
      set: async (next: Record<string, unknown>) => { for (const [key, value] of Object.entries(next)) values.set(key, value); },
      remove: async (key: string) => { values.delete(key); },
    } } } });
    try {
      const authorization = { base: "https://console.example", machine: "Chrome", code: "single-use", codeVerifier: "verifier" };
      assert.equal(await getPendingAuthorization(), null);
      await setPendingAuthorization(authorization);
      assert.deepEqual(await getPendingAuthorization(), authorization);
      await setPendingAuthorization(null);
      assert.equal(await getPendingAuthorization(), null);
    } finally {
      if (previous) Object.assign(globalThis, { chrome: previous });
      else Reflect.deleteProperty(globalThis, "chrome");
    }
  });
});
