import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { bindApi, get, post, patch, put, del, parseQuery } from "./api.js";

describe("REST → RPC adapter", () => {
  const calls: { method: string; payload: unknown }[] = [];
  bindApi({
    call: async <T>(method: string, payload?: unknown) => {
      calls.push({ method, payload });
      return { echo: method } as T;
    },
  });

  it("maps list GETs to `<entity>.list` with the query string as payload", async () => {
    await get("/accounts?spaceId=s1");
    await get("/transactions?spaceId=s1&from=2026-01-01&limit=200&q=cafe");
    assert.deepEqual(calls.pop(), { method: "transactions.list", payload: { spaceId: "s1", from: "2026-01-01", limit: "200", q: "cafe" } });
    assert.deepEqual(calls.pop(), { method: "accounts.list", payload: { spaceId: "s1" } });
  });

  it("moves the path id into the payload for item routes", async () => {
    await patch("/accounts/abc", { name: "HDFC" });
    await del("/transactions/xyz");
    await get("/envelopes/e1/history");
    await post("/holdings/h1/trade", { side: "buy", quantity: 2, price: 10 });
    await get("/goals/g1/contributions");
    await del("/envelope-allocations/a1");
    await del("/goal-contributions/c1");
    // asserted in reverse call order
    assert.deepEqual(calls.pop(), { method: "goalContributions.delete", payload: { id: "c1" } });
    assert.deepEqual(calls.pop(), { method: "envelopeAllocations.delete", payload: { id: "a1" } });
    assert.deepEqual(calls.pop(), { method: "goals.contributions", payload: { id: "g1" } });
    assert.deepEqual(calls.pop(), { method: "holdings.trade", payload: { side: "buy", quantity: 2, price: 10, id: "h1" } });
    assert.deepEqual(calls.pop(), { method: "envelopes.history", payload: { id: "e1" } });
    assert.deepEqual(calls.pop(), { method: "transactions.delete", payload: { id: "xyz" } });
    assert.deepEqual(calls.pop(), { method: "accounts.update", payload: { name: "HDFC", id: "abc" } });
  });

  it("prefers the literal nested routes over the wildcard", async () => {
    await post("/envelopes/fill", { spaceId: "s1" });
    await post("/envelopes/transfer", { spaceId: "s1", fromId: "a", toId: "b", amount: 5 });
    await post("/envelopes/e1/allocate", { amount: 5 });
    await post("/holdings/prices", { spaceId: "s1", prices: [] });
    await post("/retirement/project", { spaceId: "s1" });
    await post("/networth/snapshot", { spaceId: "s1" });
    await put("/budgets", { spaceId: "s1", categoryId: "c", amount: 5 });
    await put("/finance-plan", { spaceId: "s1" });
    await put("/retirement", { spaceId: "s1" });
    await put("/settings", { spaceId: "s1", currency: "inr" });
    await get("/payees?spaceId=s1");
    assert.deepEqual(calls.pop(), { method: "payees.list", payload: { spaceId: "s1" } });
    assert.deepEqual(calls.pop(), { method: "settings.update", payload: { spaceId: "s1", currency: "inr" } });
    assert.deepEqual(calls.pop(), { method: "retirement.save", payload: { spaceId: "s1" } });
    assert.deepEqual(calls.pop(), { method: "financePlan.save", payload: { spaceId: "s1" } });
    assert.deepEqual(calls.pop(), { method: "budgets.set", payload: { spaceId: "s1", categoryId: "c", amount: 5 } });
    assert.deepEqual(calls.pop(), { method: "networth.snapshot", payload: { spaceId: "s1" } });
    assert.deepEqual(calls.pop(), { method: "retirement.project", payload: { spaceId: "s1" } });
    assert.deepEqual(calls.pop(), { method: "holdings.updatePrices", payload: { spaceId: "s1", prices: [] } });
    assert.deepEqual(calls.pop(), { method: "envelopes.allocate", payload: { amount: 5, id: "e1" } });
    assert.deepEqual(calls.pop(), { method: "envelopes.transfer", payload: { spaceId: "s1", fromId: "a", toId: "b", amount: 5 } });
    assert.deepEqual(calls.pop(), { method: "envelopes.fill", payload: { spaceId: "s1" } });
  });

  it("rejects unknown routes and unsupported verbs with a typed error", async () => {
    await assert.rejects(get("/nope"), (e: Error) => (e as any).code === "unknown_route");
    await assert.rejects(get("/accounts/abc"), (e: Error) => (e as any).code === "method_not_allowed");
  });

  it("parses query strings into payload values", () => {
    assert.deepEqual(parseQuery("/x?spaceId=a&includeArchived=true&limit=200"), { spaceId: "a", includeArchived: true, limit: "200" });
    assert.deepEqual(parseQuery("/x"), {});
  });
});

describe("host router shim", () => {
  it("matches the app's route patterns", async () => {
    const { matchPath } = await import("./host-router.js");
    assert.deepEqual(matchPath("/s/:spaceId/*", "/s/abc/transactions?x=1"), { spaceId: "abc" });
    assert.deepEqual(matchPath("/s/:spaceId/calculators/:calcId", "/s/abc/calculators/emi"), { spaceId: "abc", calcId: "emi" });
    assert.equal(matchPath("/s/:spaceId/calculators/:calcId", "/s/abc/overview"), null);
  });
});
