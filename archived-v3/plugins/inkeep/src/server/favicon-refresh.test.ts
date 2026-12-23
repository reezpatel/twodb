import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Effect } from "effect";
import { PluginClient } from "@twodb/plugin-sdk/server";
import { refreshWorkspaceFavicons, refreshAllFavicons, startFaviconRefresh, MAX_AGE_MS, type FaviconRefreshStore } from "./favicon-refresh.js";
import type { BookmarkRow } from "./repository.js";

/**
 * The job's control flow against an in-memory store, a recording object store and a stubbed fetcher.
 * What matters: the batch bounds the fan-out, a successful fetch writes a NEW key and deletes the old
 * one, a failed one records the attempt without touching the icon, and a gap follows every fetch.
 */
const bookmark = (id: string, over: Partial<BookmarkRow> = {}): BookmarkRow => ({
  id,
  workspace_id: "ws",
  folder_id: null,
  url: `https://${id}.example`,
  title: null,
  description: null,
  favicon_key: null,
  favicon_content_type: null,
  favicon_fetched_at: null,
  position: 0,
  prev_folder_id: null,
  rev: 1,
  updated_at: new Date(),
  created_by: null,
  created_at: new Date(),
  ...over,
});

describe("bookmark favicon refresh job", () => {
  it("refreshes at most `batch` due bookmarks: new key written, old key deleted, attempt recorded, gap after every fetch", async () => {
    const due = [bookmark("a", { favicon_key: "old/a" }), bookmark("b"), bookmark("c")];
    const writes: Array<{ id: string; patch: unknown }> = [];
    const storage: string[] = [];
    const cutoffs: Date[] = [];
    let fetches = 0;
    let gaps = 0;
    const store: FaviconRefreshStore = {
      dueBookmarks: (_ws, olderThan, limit) =>
        Effect.sync(() => {
          cutoffs.push(olderThan);
          return due.slice(0, limit);
        }),
      setFavicon: (_ws, id, patch) =>
        Effect.sync(() => {
          writes.push({ id, patch });
        }),
      workspaces: () => Effect.sync(() => ["ws"]),
    };
    const client = {
      storage: {
        put: (key: string) =>
          Effect.sync(() => {
            storage.push(`put ${key}`);
          }),
        delete: (key: string) =>
          Effect.sync(() => {
            storage.push(`delete ${key}`);
          }),
      },
    } as unknown as typeof PluginClient.Service;

    const result = await refreshWorkspaceFavicons({
      run: <A, R>(effect: Effect.Effect<A, unknown, R>): Promise<A> => Effect.runPromise(effect as Effect.Effect<A, unknown, never>),
      client,
      bootstrap: { pluginId: "inkeep", invocationKey: "test", hostSocketPath: "", token: "" } as never,
      store,
      fetchFavicon: async (url) => {
        fetches += 1;
        // "b" has no icon today; everything else does.
        return url.includes("//b.") ? { favicon: null, faviconContentType: null } : { favicon: Buffer.from("png"), faviconContentType: "image/png" };
      },
      batch: 2,
      gap: async () => {
        gaps += 1;
      },
      now: () => new Date("2026-12-19T00:00:00Z"),
    }, "ws");

    assert.deepEqual(result, { attempted: 2, updated: 1 }, "two due, one got an icon");
    assert.equal(fetches, 2, "exactly the batch was fetched");
    assert.equal(gaps, 2, "a gap after every fetch");
    assert.equal(+cutoffs[0]!, +new Date("2026-12-19T00:00:00Z") - MAX_AGE_MS, "cutoff is MAX_AGE before now");
    assert.equal(writes.length, 2, "every attempt is recorded");
    assert.equal(writes[0]!.id, "a");
    assert.match(String((writes[0]!.patch as { faviconKey: string }).faviconKey), /^assets\/ws\/bookmark-favicon\/bmk-[0-9A-Z]{26}$/);
    assert.deepEqual(writes[1]!.patch, { faviconKey: null, faviconContentType: null }, "no icon → attempt recorded, existing key kept");
    assert.deepEqual(storage, [`put ${(writes[0]!.patch as { faviconKey: string }).faviconKey}`, "delete old/a"], "new object stored, superseded one deleted");
  });

  it("refreshAllFavicons visits every workspace in order and survives one failing workspace", async () => {
    const seen: string[] = [];
    const logs: string[] = [];
    const store: FaviconRefreshStore = {
      dueBookmarks: (workspaceId) =>
        Effect.sync(() => {
          seen.push(workspaceId);
          if (workspaceId === "ws2") throw new Error("database exploded");
          return [];
        }),
      setFavicon: () => Effect.void,
      workspaces: () => Effect.sync(() => ["ws1", "ws2", "ws3"]),
    };
    const result = await refreshAllFavicons({
      run: <A, R>(effect: Effect.Effect<A, unknown, R>): Promise<A> => Effect.runPromise(effect as Effect.Effect<A, unknown, never>),
      client: {} as never,
      bootstrap: { pluginId: "inkeep", invocationKey: "test", hostSocketPath: "", token: "" } as never,
      store,
      log: (m) => logs.push(m),
    });
    assert.deepEqual(seen, ["ws1", "ws2", "ws3"], "all workspaces attempted, in order");
    assert.deepEqual(result.map((r) => r.workspaceId), ["ws1", "ws3"], "the failing workspace is skipped, not fatal");
    assert.ok(logs.some((l) => l.includes("ws2") && l.includes("exploded")), "the failure is logged with its workspace");
  });

  it("the timer fires its first wake, re-arms after it, and stop() cancels it", async () => {
    let wakes = 0;
    const store: FaviconRefreshStore = {
      dueBookmarks: () => Effect.sync(() => []),
      setFavicon: () => Effect.void,
      workspaces: () =>
        Effect.sync(() => {
          wakes += 1;
          return [];
        }),
    };
    const stop = startFaviconRefresh(
      {
        run: <A, R>(effect: Effect.Effect<A, unknown, R>): Promise<A> => Effect.runPromise(effect as Effect.Effect<A, unknown, never>),
        client: {} as never,
        bootstrap: {} as never,
        store,
        log: () => {},
      },
      { firstWakeMs: 5 },
    );
    await new Promise((r) => setTimeout(r, 40));
    stop();
    const afterStop = wakes;
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(wakes >= 1, "the first wake ran");
    assert.equal(wakes, afterStop, "no wake runs after stop()");
  });
});

