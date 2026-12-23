import { Effect } from "effect";
import type { SqlError } from "@effect/sql/SqlError";
import type { PluginDatabase } from "@twodb/plugin-sdk/server";
import { parseSiteConfig, type SiteConfig } from "./engine/siteconfig.js";
import type { FileEntry } from "./engine/match.js";

export interface LiveSite {
  siteId: string;
  workspaceId: string;
  versionId: string;
  versionNumber: number;
  config: SiteConfig;
  files: Map<string, FileEntry>;
}

const HOST_TTL_MS = 10_000;
const MAX_VERSIONS = 100;

export function normalizeHost(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const first = raw.split(",")[0]!.trim().toLowerCase();
  const h = first.startsWith("[") ? first.slice(1, first.indexOf("]")) : first.replace(/:\d+$/, "");
  return h.replace(/\.$/, "") || null;
}

interface HostPointer {
  at: number;
  siteId: string | null;
  workspaceId: string | null;
  versionId: string | null;
  versionNumber: number;
}

interface VersionEntry {
  config: SiteConfig;
  files: Map<string, FileEntry>;
}

/**
 * host → live version, kept in memory. Finalized versions are immutable, so they are cached by id; the host → active
 * version pointer expires after a few seconds and is dropped immediately on local changes, so an activation becomes
 * visible quickly.
 */
export class SiteResolver {
  private readonly hosts = new Map<string, HostPointer>();
  private readonly versions = new Map<string, VersionEntry>();
  /** Set from the plugin's own settings; `<slug>.<sitesDomain>` serves a site without a registered domain. */
  sitesDomain: string | null = null;

  constructor(private readonly sql: PluginDatabase) {}

  forHost(host: string): Effect.Effect<LiveSite | null, SqlError> {
    const self = this;
    return Effect.gen(function* () {
      let ptr = self.hosts.get(host);
      if (!ptr || Date.now() - ptr.at > HOST_TTL_MS) {
        ptr = { at: Date.now(), ...(yield* self.lookup(host)) };
        self.hosts.set(host, ptr);
        if (self.hosts.size > 10_000) self.hosts.clear();
      }
      if (!ptr.siteId || !ptr.versionId || !ptr.workspaceId) return null;
      const v = yield* self.loadVersion(ptr.versionId);
      if (!v) return null;
      return { siteId: ptr.siteId, workspaceId: ptr.workspaceId, versionId: ptr.versionId, versionNumber: ptr.versionNumber, ...v } satisfies LiveSite;
    });
  }

  invalidateSite(siteId: string) {
    for (const [h, p] of this.hosts) if (p.siteId === siteId) this.hosts.delete(h);
    // A host that was unknown before may now belong to this site.
    for (const [h, p] of this.hosts) if (!p.siteId) this.hosts.delete(h);
  }

  forgetVersion(versionId: string) {
    this.versions.delete(versionId);
  }

  private lookup(host: string): Effect.Effect<Omit<HostPointer, "at">, SqlError> {
    const self = this;
    const miss = { siteId: null, workspaceId: null, versionId: null, versionNumber: 0 };
    return Effect.gen(function* () {
      const byDomain = (yield* self.sql`select s.id, s.workspace_id, s.active_version_id
        from site_domain d join site s on s.id = d.site_id where d.host = ${host}`) as Array<{
        id: string;
        workspace_id: string;
        active_version_id: string | null;
      }>;
      let row = byDomain[0];
      if (!row && self.sitesDomain && host.endsWith(`.${self.sitesDomain}`)) {
        const slug = host.slice(0, -(self.sitesDomain.length + 1));
        if (slug && !slug.includes(".")) {
          const bySlug = (yield* self.sql`select id, workspace_id, active_version_id from site where slug = ${slug}`) as typeof byDomain;
          row = bySlug[0];
        }
      }
      if (!row) return miss;
      if (!row.active_version_id) return { ...miss, siteId: row.id, workspaceId: row.workspace_id };
      const versions = (yield* self.sql`select number from site_version where id = ${row.active_version_id}`) as Array<{ number: number }>;
      return {
        siteId: row.id,
        workspaceId: row.workspace_id,
        versionId: row.active_version_id,
        versionNumber: Number(versions[0]?.number ?? 0),
      };
    });
  }

  private loadVersion(versionId: string): Effect.Effect<VersionEntry | null, SqlError> {
    const self = this;
    return Effect.gen(function* () {
      const hit = self.versions.get(versionId);
      if (hit) {
        self.versions.delete(versionId); // LRU: re-insert as most recent
        self.versions.set(versionId, hit);
        return hit;
      }
      const versions = (yield* self.sql`select config from site_version where id = ${versionId}`) as Array<{ config: unknown }>;
      if (!versions[0]) return null;
      const rows = (yield* self.sql`select path, sha256, size, content_type from site_file where version_id = ${versionId}`) as Array<{
        path: string;
        sha256: string;
        size: string | number;
        content_type: string;
      }>;
      const files = new Map<string, FileEntry>();
      for (const r of rows) files.set(r.path, { path: r.path, sha256: r.sha256, size: Number(r.size), contentType: r.content_type });
      let config: SiteConfig;
      try {
        config = parseSiteConfig(versions[0].config);
      } catch {
        // A version finalized with a config this build cannot read still serves its files with defaults.
        config = {};
      }
      const entry: VersionEntry = { config, files };
      self.versions.set(versionId, entry);
      if (self.versions.size > MAX_VERSIONS) self.versions.delete(self.versions.keys().next().value!);
      return entry;
    });
  }
}
