import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { lastSyncRelative, syncDetails } from "../src/sync-view.js";
import { emptyState } from "../src/sync/types.js";

describe("Inkeep extension sync view", () => {
  const now = Date.UTC(2025, 5, 18, 12);

  it("derives stable compact relative time from the stored timestamp", () => {
    assert.equal(lastSyncRelative(now, now), "just now");
    assert.equal(lastSyncRelative(now - 59_999, now), "just now");
    assert.equal(lastSyncRelative(now - 60_000, now), "1m ago");
    assert.equal(lastSyncRelative(now - 59 * 60_000, now), "59m ago");
    assert.equal(lastSyncRelative(now - 60 * 60_000, now), "1h ago");
    assert.equal(lastSyncRelative(now - 23 * 60 * 60_000, now), "23h ago");
    assert.equal(lastSyncRelative(now - 24 * 60 * 60_000, now), "1d ago");
    assert.equal(lastSyncRelative(now - 49 * 60 * 60_000, now), "2d ago");
  });

  it("does not produce negative or invalid elapsed-time labels", () => {
    assert.equal(lastSyncRelative(now + 60_000, now), "just now");
    assert.equal(lastSyncRelative(null, now), undefined);
    assert.equal(lastSyncRelative(0, now), undefined);
    assert.equal(lastSyncRelative(Number.NaN, now), undefined);
    assert.equal(lastSyncRelative(Number.POSITIVE_INFINITY, now), undefined);
    assert.equal(lastSyncRelative(now, Number.NaN), undefined);
  });

  it("retains the exact timestamp alongside relative text and maps worker state", () => {
    const state = {
      ...emptyState(),
      lastSyncAt: now - 5 * 60_000,
      lastRev: 12,
      lastStats: {
        pulled: { created: 2, updated: 1, removed: 0 },
        pushed: { created: 4, updated: 0, removed: 0 },
        conflicts: 1,
        errors: [],
      },
    };
    const details = syncDetails({ running: false, state }, now);
    assert.equal(details.lastSyncLabel, new Date(state.lastSyncAt).toLocaleString());
    assert.equal(details.lastSyncRelative, "5m ago");
    assert.equal(details.activityLabel, "3 received · 4 sent · 1 conflict");
    assert.equal(details.status, "ready");
    assert.equal(details.revision, 12);
  });

  it("prioritizes stored sync errors over the transient running flag", () => {
    const state = { ...emptyState(), lastError: "Console unavailable" };
    assert.deepEqual(syncDetails({ running: true, state }, now), {
      status: "error",
      lastSyncLabel: "Not synced yet",
      lastSyncRelative: undefined,
      activityLabel: "No sync has completed yet",
      error: "Console unavailable",
      revision: 0,
      trackedItems: 0,
    });
  });
});
