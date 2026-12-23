//! Background favicon refresh for bookmarks.
//!
//! Favicons are fetched when a bookmark is created (or its URL changes) and never again: sites rebrand,
//! icon URLs expire, and bookmarks that arrive through browser sync (`sync.push`) never get one. This job
//! tops them up quietly:
//!
//! - every [`WAKE_INTERVAL_MS`] the plugin looks for bookmarks whose last attempt is older than
//!   [`MAX_AGE_MS`] (or was never made) and refreshes at most [`BATCH`] per workspace per wake;
//! - the first wake is delayed by a random amount after boot and every fetch by a random gap, so a
//!   fleet of consoles (or a restart loop) never hits the same sites in lockstep;
//! - a refresh is a favicon-only fetch (no preview image), 10 s per request, stored under a new key
//!   with the old object deleted; it never bumps the bookmark's sync revision, so browsers are not
//!   told about a cosmetic change.
//!
//! Storage writes need an invocation. The job mints its own with `issuePluginInvocation` (the console
//! re-signs it with the plugin as caller — it can only impersonate itself) and binds it as
//! `CurrentInvocation`, exactly like the public-site path in `publish`.

import { Effect } from "effect";
import { CurrentInvocation, PluginClient, issuePluginInvocation, type PluginBootstrap, type PluginClientService } from "@twodb/plugin-sdk/server";
import { ulid } from "ulid";
import * as repo from "./repository.js";
import { fetchFaviconOnly } from "./lib/link-metadata.js";

/** The seams a test replaces: the favicon fetcher and the three repository calls the job makes. */
export interface FaviconRefreshStore {
  dueBookmarks: (workspaceId: string, olderThan: Date, limit: number) => Effect.Effect<readonly repo.BookmarkRow[], unknown, any>;
  setFavicon: (workspaceId: string, id: string, patch: { faviconKey: string | null; faviconContentType: string | null; clear?: boolean }) => Effect.Effect<void, unknown, any>;
  workspaces: () => Effect.Effect<string[], unknown, any>;
}

const liveStore: FaviconRefreshStore = {
  dueBookmarks: repo.bookmarksDueForFavicon,
  setFavicon: repo.setBookmarkFavicon,
  workspaces: repo.bookmarkWorkspaceIds,
};

/** How often the job wakes up to look for due bookmarks. */
export const WAKE_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** A favicon is refreshed when its last attempt is older than this. */
export const MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;
/** Most favicons refreshed per workspace per wake (the rest wait for the next wake). */
export const BATCH = 50;
/** Random pause between two fetches, so one wake never bursts at a site or at this process. */
export const GAP_MIN_MS = 200;
export const GAP_MAX_MS = 600;
/** Upper bound for the initial post-boot delay, so restarts don't align wakes. */
export const BOOT_JITTER_MS = 3 * 60 * 60 * 1000;

export const randomBetween = (min: number, max: number) => min + Math.random() * (max - min);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface FaviconRefreshDeps {
  /** Runs an Effect that needs the plugin database (the layer lives in `main.ts`). */
  run: <A, R>(effect: Effect.Effect<A, unknown, R>) => Promise<A>;
  client: PluginClientService;
  bootstrap: PluginBootstrap;
  /** Defaults to the live repository. */
  store?: FaviconRefreshStore;
  /** Defaults to the favicon-only fetcher. */
  fetchFavicon?: (url: string) => Promise<{ favicon: Buffer | null; faviconContentType: string | null }>;
  /** Per-workspace batch per wake; defaults to [`BATCH`]. */
  batch?: number;
  /** Pause between two fetches; defaults to the random gap. Tests pass `async () => {}`. */
  gap?: () => Promise<void>;
  now?: () => Date;
  log?: (message: string) => void;
}

export interface WorkspaceRefreshResult {
  workspaceId: string;
  attempted: number;
  updated: number;
}

/** Refreshes due favicons for ONE workspace (at most `batch` bookmarks), serially with a gap between fetches. */
export async function refreshWorkspaceFavicons(deps: FaviconRefreshDeps, workspaceId: string): Promise<{ attempted: number; updated: number }> {
  const store = deps.store ?? liveStore;
  const fetch = deps.fetchFavicon ?? fetchFaviconOnly;
  const olderThan = new Date((deps.now ?? (() => new Date()))().getTime() - MAX_AGE_MS);
  const due = await deps.run(store.dueBookmarks(workspaceId, olderThan, deps.batch ?? BATCH));
  let updated = 0;
  // Every storage call runs as the plugin itself for this workspace.
  const invocation = issuePluginInvocation(deps.bootstrap, { workspaceId, deadlineMs: 60_000 });
  const asPlugin = <A>(effect: Effect.Effect<A, unknown, any>): Promise<A> =>
    deps.run(effect.pipe(Effect.provideService(CurrentInvocation, invocation), Effect.provideService(PluginClient, deps.client)));
  for (const bookmark of due) {
    const { favicon, faviconContentType } = await fetch(bookmark.url);
    if (favicon && faviconContentType) {
      const key = repo.assetKey(workspaceId, "bookmark-favicon", `bmk-${ulid()}`);
      await asPlugin(deps.client.storage.put(key, favicon, faviconContentType));
      await deps.run(store.setFavicon(workspaceId, bookmark.id, { faviconKey: key, faviconContentType }));
      // The superseded icon is garbage once the row points at the new one; a failed delete is harmless.
      if (bookmark.favicon_key) await asPlugin(deps.client.storage.delete(bookmark.favicon_key)).catch(() => undefined);
      updated += 1;
    } else {
      // No usable icon: record the attempt so the site is not asked again for another MAX_AGE_MS. The
      // bookmark keeps whatever icon it had (a stale icon beats a blank row).
      await deps.run(store.setFavicon(workspaceId, bookmark.id, { faviconKey: null, faviconContentType: null }));
    }
    await (deps.gap ?? (() => sleep(randomBetween(GAP_MIN_MS, GAP_MAX_MS))))();
  }
  return { attempted: due.length, updated };
}

/** One wake: every workspace with bookmarks, one after another (bounded fan-out is the whole point). */
export async function refreshAllFavicons(deps: FaviconRefreshDeps): Promise<WorkspaceRefreshResult[]> {
  const workspaces = await deps.run((deps.store ?? liveStore).workspaces());
  const out: WorkspaceRefreshResult[] = [];
  for (const workspaceId of workspaces) {
    try {
      out.push({ workspaceId, ...(await refreshWorkspaceFavicons(deps, workspaceId)) });
    } catch (error) {
      (deps.log ?? console.warn)(`[inkeep] favicon refresh failed for workspace ${workspaceId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return out;
}

/**
 * Starts the loop and returns a stop function. The first wake is jittered after boot; later wakes are
 * [`WAKE_INTERVAL_MS`] apart with a little jitter so repeated restarts never synchronise.
 */
export function startFaviconRefresh(deps: FaviconRefreshDeps, options: { firstWakeMs?: number } = {}): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const wake = async () => {
    if (stopped) return;
    try {
      const result = await refreshAllFavicons(deps);
      const touched = result.reduce((n, r) => n + r.updated, 0);
      if (touched > 0) (deps.log ?? console.log)(`[inkeep] favicon refresh: ${touched} icon(s) updated across ${result.length} workspace(s)`);
    } catch (error) {
      (deps.log ?? console.warn)(`[inkeep] favicon refresh wake failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      if (!stopped) timer = setTimeout(() => void wake(), WAKE_INTERVAL_MS + randomBetween(0, 10 * 60 * 1000));
    }
  };
  timer = setTimeout(() => void wake(), options.firstWakeMs ?? randomBetween(0, BOOT_JITTER_MS));
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}

