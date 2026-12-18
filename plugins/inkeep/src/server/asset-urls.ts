// Presigned attachment URLs. Pins/bookmarks carry object keys; clients (Android app, console UI) render the
// bytes straight from object storage via short-lived presigned GETs instead of streaming through the plugin.
// URLs are minted per response page with bounded concurrency and only for rows that actually have the asset,
// so a board of 50 text pins costs zero presign round-trips.
import { Effect } from "effect";
import { PluginClient, type CurrentInvocation } from "@twodb/plugin-sdk/server";
import type { HostError } from "@twodb/plugin-protocol";
import type { Bookmark, Pin } from "./domain.js";
import type { BookmarkRow, PinRow } from "./repository.js";

/** Presigned attachment URLs are valid for 15 minutes (the host caps at 1 h); clients refresh on data reload. */
export const ASSET_URL_TTL_SECONDS = 900;
/** Upper bound on simultaneous presign RPCs while decorating one page (pin assets count towards this). */
const PRESIGN_CONCURRENCY = 8;

type Requirements = CurrentInvocation | PluginClient;

const presignGet = (key: string) =>
  Effect.flatMap(PluginClient, (client) => client.storage.presignGet(key, ASSET_URL_TTL_SECONDS)).pipe(
    Effect.map((op) => op.url),
    // A URL is an optimisation: a missing object or a host without a public endpoint must not fail the listing.
    Effect.catchAll((error: HostError) => {
      if (error.code !== "storage_not_found") console.warn(`[inkeep] asset url: ${key}: ${error.code} ${error.message}`);
      return Effect.succeed(null);
    }),
  );

/** One presign job: the storage key and the callback once signed. */
type Job = { key: string; set: (url: string) => void };

const jobsForPin = (row: PinRow, out: Pin): Job[] => {
  const jobs: Job[] = [];
  // Uploaded assets, in order. `mediaUrl` mirrors the first one for single-asset clients.
  row.assets.forEach((asset, index) => {
    if (asset.key) jobs.push({ key: asset.key, set: (url) => void (out.assets[index] && (out.assets[index]!.url = url)) });
  });
  if (row.assets[0]?.key) jobs.push({ key: row.assets[0].key, set: (url) => void (out.mediaUrl = url) });
  if (row.image_key && row.image_content_type) jobs.push({ key: row.image_key, set: (url) => void (out.imageUrl = url) });
  if (row.favicon_key && row.favicon_content_type) jobs.push({ key: row.favicon_key, set: (url) => void (out.faviconUrl = url) });
  return jobs;
};

const jobsForBookmark = (row: BookmarkRow, out: Bookmark): Job[] =>
  row.favicon_key && row.favicon_content_type ? [{ key: row.favicon_key, set: (url) => void (out.faviconUrl = url) }] : [];

const run = (jobs: Job[]) =>
  Effect.forEach(jobs, (job) => Effect.map(presignGet(job.key), (url) => url && job.set(url)), { concurrency: PRESIGN_CONCURRENCY });

/** `rows` and `dtos` are index-aligned (both come from the same query in order). */
export const withPinAssetUrls = (rows: readonly PinRow[], dtos: Pin[]): Effect.Effect<Pin[], never, Requirements> =>
  Effect.as(Effect.forEach(dtos, (dto, i) => run(jobsForPin(rows[i]!, dto))), dtos);

export const withPinAssetUrl = (row: PinRow, dto: Pin): Effect.Effect<Pin, never, Requirements> => Effect.as(run(jobsForPin(row, dto)), dto);

export const withBookmarkAssetUrls = (rows: readonly BookmarkRow[], dtos: Bookmark[]): Effect.Effect<Bookmark[], never, Requirements> =>
  Effect.as(Effect.forEach(dtos, (dto, i) => run(jobsForBookmark(rows[i]!, dto))), dtos);

export const withBookmarkAssetUrl = (row: BookmarkRow, dto: Bookmark): Effect.Effect<Bookmark, never, Requirements> =>
  Effect.as(run(jobsForBookmark(row, dto)), dto);

