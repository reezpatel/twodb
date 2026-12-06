import { useEffect, useState, type ImgHTMLAttributes } from "react";

/**
 * Assets live in object storage behind presigned URLs that expire. Documents (covers, inline images) only store the
 * durable asset id (`asset:<id>`); this resolver turns ids into short-lived presigned GET URLs, cached ~5 minutes.
 */
export const ASSET_SCHEME = "asset:";

export const ASSET_URL_TTL_MS = 5 * 60_000;

export interface AssetUrlEntry {
  url: string;
  /** epoch ms after which the URL must be fetched again */
  expiresAt: number;
}

export type AssetUrlFetcher = (assetId: string) => Promise<{ url?: string | null } | string | null | undefined>;

interface Cache {
  entries: Map<string, AssetUrlEntry>;
  pending: Map<string, Promise<string | null>>;
}

const cache: Cache = { entries: new Map(), pending: new Map() };

export function assetIdOf(src: unknown): string | null {
  if (typeof src !== "string") return null;
  const trimmed = src.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith(ASSET_SCHEME)) return trimmed.slice(ASSET_SCHEME.length) || null;
  // legacy / newer content may carry a plugin-relative path
  const m = /^\/?(?:api|two-draw)\/assets\/([A-Za-z0-9_-]+)(?:[?#].*)?$/.exec(trimmed);
  return m ? m[1] : null;
}

/** The durable value stored in content for an uploaded asset. */
export const assetRef = (id: string) => `${ASSET_SCHEME}${id}`;

export function isAssetRef(src: unknown): boolean {
  return assetIdOf(src) !== null;
}

/** Drop cached URLs (e.g. the plugin view was unmounted or the Space changed). */
export function clearAssetUrls() {
  cache.entries.clear();
  cache.pending.clear();
}

/**
 * Resolve an asset id to a presigned GET URL. Fresh entries are returned synchronously; stale or unknown ids are
 * re-fetched (concurrent callers share one request). Returns `null` when the id cannot be resolved.
 */
export function resolveAssetUrl(id: string, fetcher: AssetUrlFetcher, now: number = Date.now()): string | Promise<string | null> {
  const hit = cache.entries.get(id);
  if (hit && hit.expiresAt > now) return hit.url;
  const inflight = cache.pending.get(id);
  if (inflight) return inflight;
  const request = (async () => {
    try {
      const result = await fetcher(id);
      const url = (typeof result === "string" ? result : result?.url) ?? null;
      if (!url) return null;
      cache.entries.set(id, { url, expiresAt: now + ASSET_URL_TTL_MS });
      return url;
    } catch {
      return null;
    } finally {
      cache.pending.delete(id);
    }
  })();
  cache.pending.set(id, request);
  return request;
}

/** Hook: a renderable URL for an asset id (or any `asset:` / legacy asset path reference). */
export function useAssetUrl(src: string | null | undefined, fetcher: AssetUrlFetcher): string | null {
  const id = assetIdOf(src);
  const [url, setUrl] = useState<string | null>(() => (id ? (resolveAssetUrl(id, fetcher) as string | null) : null));
  useEffect(() => {
    let alive = true;
    if (!id) {
      setUrl(null);
      return;
    }
    const resolved = resolveAssetUrl(id, fetcher);
    if (typeof resolved === "string") setUrl(resolved);
    else void resolved.then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
    // fetcher identity is not part of the data: it only ever calls `assets.url`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  return url;
}

export type AssetImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & {
  /** Durable asset reference (`asset:<id>`, a legacy `/api/assets/<id>` path) or a plain absolute URL. */
  src: string | null | undefined;
  fetcher: AssetUrlFetcher;
};

/** `<img>` for any image reference: plain URLs render directly, asset references go through the resolver. */
export function AssetImage({ src, fetcher, alt = "", ...rest }: AssetImageProps) {
  const resolved = useAssetUrl(src, fetcher);
  if (!src) return null;
  if (!isAssetRef(src)) return <img src={src} alt={alt} {...rest} />;
  if (!resolved) return null;
  return <img src={resolved} alt={alt} {...rest} />;
}

/** Plain-DOM variant for ProseMirror node views (keeps `dom` stable while the URL loads). */
export function applyAssetSrc(img: HTMLImageElement, src: unknown, fetcher: AssetUrlFetcher): void {
  const id = assetIdOf(src);
  if (!id) {
    img.src = typeof src === "string" ? src : "";
    return;
  }
  img.removeAttribute("src");
  const resolved = resolveAssetUrl(id, fetcher);
  if (typeof resolved === "string") img.src = resolved;
  else void resolved.then((url) => url && (img.src = url));
}
