import { createReadStream } from "node:fs";
import type { Readable } from "node:stream";
import { BlobCache } from "./engine/cache.js";
import { ensureDir } from "./engine/paths.js";

/** Object-storage key of one content-addressed site blob, relative to the plugin's own prefix. */
export const blobKey = (siteId: string, sha256: string) => `sites/${siteId}/${sha256}`;

/**
 * The plugin's private disk cache of site blobs, keyed by sha256 — content-addressed, so it can never be stale.
 * Fetching is the caller's business (`load`), because a handler reads with the caller's invocation while the public
 * server reads with a plugin-signed one for the site's workspace.
 */
export class BlobStore {
  private readonly cache: BlobCache;

  constructor(dataDir: string, maxCacheMb: number) {
    this.cache = new BlobCache(ensureDir(`${dataDir}/cache`), maxCacheMb * 1048576);
  }

  /** Absolute path of the cached blob, filled by `load` on a miss. */
  localPath(sha256: string, load: () => Promise<Buffer>): Promise<string> {
    return this.cache.path(sha256, load);
  }

  stream(path: string): Readable {
    return createReadStream(path);
  }

  drop(sha256: string): Promise<void> {
    return this.cache.drop(sha256);
  }

  get stats() {
    return this.cache.stats;
  }
}
