import { Effect } from "effect";
import { PluginDatabase } from "@twodb/plugin-sdk/server";

export interface PublishSettings {
  /** Wildcard base for built-in hosts (`<slug>.<sitesDomain>`). Empty disables built-in hosts. */
  sitesDomain: string;
  maxFiles: number;
  maxFileMb: number;
  maxVersionMb: number;
  maxZipMb: number;
}

export const DEFAULT_SETTINGS: PublishSettings = {
  sitesDomain: "",
  maxFiles: 5000,
  maxFileMb: 100,
  maxVersionMb: 500,
  // The host issues presigned uploads for at most 64 MB; larger archives stream through the API route instead.
  maxZipMb: 64,
};

const normalizeDomain = (value: unknown): string => (typeof value === "string" ? value.trim().toLowerCase().replace(/^\.+/, "").replace(/\.+$/, "") : "");

/**
 * The operator's configured pages domain (`pages.example.com`) arrives in the plugin bootstrap, because the console
 * owns the install-wide setting. The plugin keeps its own row so the operator can change it from its own screen, and
 * seeds that row from the bootstrap on first boot.
 */
export const loadSettings = (seedDomain?: string) =>
  Effect.gen(function* () {
    const db = yield* PluginDatabase;
    const rows = (yield* db`select sites_domain, max_files, max_file_mb, max_version_mb, max_zip_mb from publish_setting where id = 'default'`) as Array<{
      sites_domain: string | null;
      max_files: number;
      max_file_mb: number;
      max_version_mb: number;
      max_zip_mb: number;
    }>;
    const seed = normalizeDomain(seedDomain);
    if (!rows[0]) {
      yield* db`insert into publish_setting (id, sites_domain) values ('default', ${seed || null}) on conflict (id) do nothing`;
      return { ...DEFAULT_SETTINGS, sitesDomain: seed };
    }
    const row = rows[0];
    // Seed only when the operator has never chosen: a stored value always wins, including an explicit empty one.
    if (row.sites_domain === null && seed) {
      yield* db`update publish_setting set sites_domain = ${seed}, updated_at = now() where id = 'default' and sites_domain is null`;
      return { ...DEFAULT_SETTINGS, sitesDomain: seed };
    }
    return {
      sitesDomain: normalizeDomain(row.sites_domain),
      maxFiles: Number(row.max_files),
      maxFileMb: Number(row.max_file_mb),
      maxVersionMb: Number(row.max_version_mb),
      maxZipMb: Number(row.max_zip_mb),
    };
  });

export const saveSettings = (patch: { sitesDomain?: string | null; maxFiles?: number; maxFileMb?: number; maxVersionMb?: number; maxZipMb?: number }) =>
  Effect.gen(function* () {
    const db = yield* PluginDatabase;
    const current = yield* loadSettings();
    const next: PublishSettings = {
      sitesDomain: patch.sitesDomain === undefined ? current.sitesDomain : normalizeDomain(patch.sitesDomain),
      maxFiles: patch.maxFiles ?? current.maxFiles,
      maxFileMb: patch.maxFileMb ?? current.maxFileMb,
      maxVersionMb: patch.maxVersionMb ?? current.maxVersionMb,
      maxZipMb: patch.maxZipMb ?? current.maxZipMb,
    };
    yield* db`update publish_setting set sites_domain = ${next.sitesDomain || null}, max_files = ${next.maxFiles},
      max_file_mb = ${next.maxFileMb}, max_version_mb = ${next.maxVersionMb}, max_zip_mb = ${next.maxZipMb},
      updated_at = now() where id = 'default'`;
    return next;
  });

/** The install's own public URL, so a site's preview links point at the console that serves them. */
export const siteUrlOf = (bootstrap: { site?: { siteUrl?: string } }) => bootstrap.site?.siteUrl ?? "";
