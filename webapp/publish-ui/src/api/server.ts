import type { Id, SpaceId, UploadLink } from "@twodb/app-kit/lib";
import type {
  ChannelId, ConfigDetails, ConfigValidation, DeploySession, DeploySessionDetails, DeployStart,
  DomainId, DomainInfo, Host, SessionId, ManifestDocument, PublishSettings, ReleaseConfig, ReleaseDetails,
  ReleaseFile, ReleaseId, ReleaseRow, SiteDetails, SiteId, SiteListItem, SiteRef, SiteStatus, PendingOperation,
  SpaceId as PublishSpaceId, UsageDetails,
} from "../types.ts";

/**
 * The generated Rust contract's JSON representation. This is deliberately separate from the
 * management view models: server rows do not expose actor names or presentation-only projections.
 * When the contract changes, this file and its tests are the only transport boundary to update.
 */
export interface ServerMethods {
  "publish.overview": { params: Record<string, never>; result: ServerOverview };
  "publish.sites.create": { params: { space: PublishSpaceId; name: string; slug?: string; operation_id: string }; result: ServerSiteDetails };
  "publish.sites.get": { params: { site: SiteId }; result: ServerSiteDetails };
  "publish.sites.rename": { params: { site: SiteId; name: string; expected_revision: number }; result: ServerSite };
  "publish.sites.move": { params: { site: SiteId; source_space: PublishSpaceId; target_space: PublishSpaceId; expected_revision: number }; result: ServerSite };
  "publish.sites.set_enabled": { params: { site: SiteId; enabled: boolean; expected_revision: number }; result: ServerSite };
  "publish.sites.delete": { params: { site: SiteId; name: string; expected_revision: number }; result: null };
  "publish.sites.retry_cleanup": { params: { site: SiteId }; result: ServerSiteDetails };
  "publish.sites.suspend": { params: { site: SiteId; suspended: boolean }; result: ServerSite };
  "publish.deploy.start": { params: { site: SiteId; operation_id: string; kind: string; files: ServerFileSpec[]; manifest_hash: string | null; chunk_count: number | null; message: string; channel: ChannelId | null; promote: boolean }; result: ServerUpload };
  "publish.deploy.put_chunk": { params: { site: SiteId; upload: SessionId; index: number; hash: string; files: ServerFileSpec[] }; result: null };
  "publish.deploy.close_manifest": { params: { site: SiteId; upload: SessionId }; result: ServerUpload };
  "publish.deploy.list": { params: { site: SiteId }; result: ServerUpload[] };
  "publish.deploy.get": { params: { site: SiteId; upload: SessionId }; result: ServerUpload };
  "publish.upload.finish": { params: { site: SiteId; upload: SessionId; path: string; attempt: string }; result: ServerUpload };
  "publish.deploy.abort": { params: { site: SiteId; upload: SessionId }; result: null };
  "publish.deploy.finalize": { params: { site: SiteId; upload: SessionId; finalize_key: string }; result: ServerRelease };
  "publish.releases.retry_prepare": { params: { site: SiteId; release: ReleaseId }; result: ServerRelease };
  "publish.releases.list": { params: { site: SiteId; after: string | null; count: number }; result: ServerRelease[] };
  "publish.releases.get": { params: { site: SiteId; release: ReleaseId }; result: { release: ServerRelease; files: ServerReleaseFile[] } };
  "publish.releases.files": { params: { site: SiteId; release: ReleaseId; after: string | null; count: number }; result: ServerReleaseFile[] };
  "publish.releases.delete": { params: { site: SiteId; release: ReleaseId; expected_created_at: number; expected_manifest_hash: string }; result: null };
  "publish.channels.list": { params: { site: SiteId }; result: ServerChannel[] };
  "publish.channels.create": { params: { site: SiteId; operation_id: string; name: string; expires_at: number }; result: ServerChannel };
  "publish.channels.update": { params: { site: SiteId; channel: ChannelId; expires_at: number; expected_revision: number }; result: ServerChannel };
  "publish.channels.promote": { params: { site: SiteId; channel: ChannelId; release: ReleaseId; expected_revision: number; operation_id: string; rollback: boolean }; result: ServerChannel };
  "publish.channels.delete": { params: { site: SiteId; channel: ChannelId; expected_revision: number }; result: null };
  "publish.config.get": { params: { site: SiteId }; result: ServerConfig };
  "publish.config.validate": { params: { site: SiteId; config: unknown; release: ReleaseId | null }; result: { valid: boolean; errors: string[]; warnings: string[] } };
  "publish.config.save_draft": { params: { site: SiteId; config: unknown; expected_revision: number }; result: ServerConfig };
  "publish.config.apply": { params: { site: SiteId; config: unknown; expected_config_revision: number; source_release: ReleaseId; expected_channel_revision: number; operation_id: string }; result: ServerRelease };
  "publish.domains.list": { params: { site: SiteId }; result: ServerDomain[] };
  "publish.domains.add": { params: { site: SiteId; hostname: string; operation_id: string }; result: ServerDomain };
  "publish.domains.verify": { params: { site: SiteId; domain: DomainId }; result: ServerDomain };
  "publish.domains.retry": { params: { site: SiteId; domain: DomainId; operation_id: string }; result: ServerDomain };
  "publish.domains.set_primary": { params: { site: SiteId; domain: DomainId; redirect_to: DomainId | null }; result: ServerDomain };
  "publish.domains.remove": { params: { site: SiteId; domain: DomainId }; result: null };
  "publish.usage.get": { params: { site: SiteId | null; days: number }; result: ServerUsage };
  "publish.settings.get": { params: Record<string, never>; result: ServerSettings };
  "publish.settings.update": { params: { base_domain: string | null; limits: PublishSettings["limits"] }; result: ServerSettings };
}
type ServerMethod = keyof ServerMethods;
type Call = <K extends ServerMethod>(method: K, params: ServerMethods[K]["params"], space?: PublishSpaceId | PublishSpaceId[]) => Promise<ServerMethods[K]["result"]>;
type Core = { redirects: { source: string; destination: string; type?: number; status?: number; preserveQuery?: boolean }[]; rewrites: { source: string; destination: string }[]; headers: { source: string; headers: { key: string; value: string }[] }[]; cleanUrls?: boolean; trailingSlashes?: "preserve" | "always" | "never"; spa?: boolean; notFoundPage?: string | null };
export interface ServerFileSpec { path: string; sha256: string; size: number; content_type?: string | null }
export interface ServerSite { id: SiteId; space: SpaceId; name: string; slug: string; default_url: string; status: SiteStatus; suspended: boolean; draft_config: Core; live_release: ReleaseId | null; live_number: number | null; release_count: number; storage_bytes: number; next_release_number: number; deleting_error: string | null; route_revision: number; config_revision: number; created_by: Id<"User">; created_at: number; updated_at: number }
export interface ServerChannel { id: ChannelId; site: SiteId; name: string; kind: "live" | "preview"; url: string; hostname: string; release: ReleaseId | null; release_number: number | null; revision: number; expires_at: number | null; grace_until: number | null; created_by: Id<"User">; created_at: number; updated_at: number }
export interface ServerRelease { id: ReleaseId; site: SiteId; number: number; status: "preparing" | "ready" | "failed"; source: "folder" | "zip" | "api" | "config"; source_release: ReleaseId | null; message: string; config: Core; config_hash: string; manifest_hash: string; file_count: number; original_bytes: number; gzip_bytes: number; brotli_bytes: number; created_by: Id<"User">; created_at: number; ready_at: number | null; failed_at: number | null; error: string | null; prepare_attempts: number; channels: string[]; protected: boolean; promotion_applied: boolean; promotion_error: string | null; prepared_files: number; created_by_name: string; api_key_name: string | null }
export interface ServerReleaseFile { path: string; sha256: string; size: number; content_type: string; gzip_size: number | null; brotli_size: number | null }
export interface ServerDomain { id: DomainId; site: SiteId; hostname: string; status: DomainInfo["status"]; certificate_state: DomainInfo["certificate_state"]; certificate_expires_at: number | null; created_by: Id<"User">; txt_name: string; txt_value: string; cname_target: string; ownership_verified: boolean; route_verified: boolean; redirect_to: DomainId | null; pending_expires_at: number | null; last_checked_at: number | null; next_attempt_at: number | null; attempts: number; last_error: string | null; created_at: number }
export interface ServerUpload { id: SessionId; site: SiteId; kind: DeploySession["kind"]; state: DeploySession["state"]; operation_id: string; manifest_complete: boolean; manifest_hash: string; file_count: number; original_bytes: number; uploaded_files: number; uploaded_bytes: number; files: { path: string; sha256: string; size: number; content_type: string; state: "pending" | "ready"; attempt: string }[]; missing: { path: string; sha256: string; size: number; attempt: string; link: UploadLink }[]; release: ReleaseId | null; error: string | null; message: string; channel: ChannelId | null; promote: boolean; created_at: number; updated_at: number; expires_at: number }
export interface ServerSiteDetails { site: ServerSite; channels: ServerChannel[]; domains: ServerDomain[]; recent_releases: ServerRelease[]; uploads: ServerUpload[] }
export interface ServerOverview { sites: ServerSite[]; base_domain: string | null; can_manage_domains: boolean; limits: PublishSettings["limits"]; storage_bytes: number; requests_30d: number; response_bytes_30d: number }
interface ServerSettings { base_domain: string | null; limits: PublishSettings["limits"] }
export const settings = (s: ServerSettings): PublishSettings => ({ base_domain: s.base_domain, max_sites: s.limits.sites, max_files_per_deploy: s.limits.files_per_release, max_file_bytes: s.limits.file_bytes, max_deploy_bytes: s.limits.release_bytes, max_previews_per_site: s.limits.channels, max_domains_per_site: s.limits.channels, preview_expiry_options_seconds: [3600, 86400, 604800, 2592000], storage_quota_bytes: s.limits.workspace_bytes, monthly_egress_quota_bytes: 0, limits: s.limits });
interface ServerConfig { draft: Core; live: Core | null; live_release: ReleaseId | null; config_revision: number }
export interface ServerUsage { site: SiteId | null; storage_bytes: number; unique_object_bytes: number; original_bytes: number; gzip_bytes: number; brotli_bytes: number; reserved_bytes: number; release_count: number; month_response_bytes: number; month_request_count: number; request_count: number; response_bytes: number; deploy_upload_bytes: number; approximate: boolean; points: { bucket: number; requests: number; response_bytes: number; status_2xx: number; status_3xx: number; status_4xx: number; status_5xx: number; cache_hits: number }[]; channels: { name: string; requests: number; response_bytes: number }[] }

export type ServerCall = (method: ServerMethod, params: unknown, space?: PublishSpaceId | PublishSpaceId[]) => Promise<unknown>;
export const serverCall = (host: Pick<Host, "call">): Call => host.call.bind(host) as Call;
export const coreConfig = (value: Core | null | undefined): ReleaseConfig => ({
  redirects: (value?.redirects ?? []).map((r, i) => ({ id: `redirect-${i}-${r.source}`, source: r.source, destination: r.destination, status: (r.type ?? r.status ?? 301) as 301 | 302 | 307 | 308 })),
  rewrites: (value?.rewrites ?? []).map((r, i) => ({ id: `rewrite-${i}-${r.source}`, source: r.source, destination: r.destination })),
  headers: (value?.headers ?? []).map((r, i) => ({ id: `header-${i}-${r.source}`, source: r.source, headers: r.headers.map((h) => ({ name: h.key, value: h.value })) })),
  clean_urls: value?.cleanUrls ?? false, trailing_slash: value?.trailingSlashes ?? "preserve",
  spa_fallback: value?.spa ? "/index.html" : null, not_found: value?.notFoundPage ?? null,
});
export const wireConfig = (config: ReleaseConfig) => ({
  cleanUrls: config.clean_urls, trailingSlashes: config.trailing_slash, spa: !!config.spa_fallback,
  notFoundPage: config.not_found,
  redirects: config.redirects.map(({ source, destination, status }) => ({ source, destination, type: status })),
  rewrites: config.rewrites.map(({ source, destination }) => ({ source, destination })),
  headers: config.headers.map(({ source, headers }) => ({ source, headers: headers.map(({ name, value }) => ({ key: name, value })) })),
});
export function channel(row: ServerChannel): import("../types.ts").ChannelInfo {
  return { id: row.id, site_id: row.site, name: row.name, kind: row.kind, hostname: row.hostname, url: row.url, release_id: row.release, release_number: row.release_number, revision: row.revision, expires_at: row.expires_at, preview_grace_until: row.grace_until, last_actor: null, last_actor_name: null, last_operation_key: null, created_by: row.created_by, created_by_name: "Workspace member", created_at: row.created_at, updated_at: row.updated_at };
}
export function release(row: ServerRelease): ReleaseRow {
  return { id: row.id, site_id: row.site, number: row.number, status: row.status, source: row.source, source_release_id: row.source_release, message: row.message, config: coreConfig(row.config), config_hash: row.config_hash, manifest_hash: row.manifest_hash, file_count: row.file_count, original_bytes: row.original_bytes, gzip_bytes: row.gzip_bytes, brotli_bytes: row.brotli_bytes, created_by: row.created_by, created_by_name: row.created_by_name, api_key_name: row.api_key_name, created_at: row.created_at, ready_at: row.ready_at, failed_at: row.failed_at, last_error: row.promotion_error ?? row.error, prepare_attempts: row.prepare_attempts, prepare_deadline: 0, prepared_files: row.prepared_files, reserved_bytes: row.status === "preparing" ? row.original_bytes : 0, retention: { keep: row.protected, retain_until: null } };
}
export function domain(row: ServerDomain): DomainInfo {
  return { id: row.id, site_id: row.site, hostname: row.hostname, url: `${locationProtocol()}//${row.hostname}`, status: row.status, redirect_to_domain_id: row.redirect_to, pending_claim_expires_at: row.pending_expires_at, verification: { txt_name: row.txt_name, txt_value: row.txt_value, cname_name: null, cname_value: row.cname_target, a_values: [], aaaa_values: [], ownership_verified: row.ownership_verified, route_verified: row.route_verified }, certificate_state: row.certificate_state, certificate_expires_at: row.certificate_expires_at, attempts: row.attempts, last_checked_at: row.last_checked_at, next_attempt_at: row.next_attempt_at, last_error: row.last_error, created_by: row.created_by, created_at: row.created_at };
}
const locationProtocol = () => globalThis.location?.protocol === "http:" ? "http:" : "https:";
export function session(row: ServerUpload): DeploySessionDetails {
  return { session: { id: row.id, site_id: row.site, kind: row.kind, state: row.state, start_operation_id: row.operation_id, created_at: row.created_at, updated_at: row.updated_at, expires_at: row.expires_at, absolute_expires_at: row.expires_at + 6 * 86_400_000, manifest_complete: row.manifest_complete, manifest_hash: row.manifest_hash, file_count: row.file_count, original_bytes: row.original_bytes, uploaded_files: row.uploaded_files, uploaded_bytes: row.uploaded_bytes, release_id: row.release, message: row.message, target_channel: row.channel, promote: row.promote, promotion_applied: false, last_error: row.error }, missing: row.missing.map((m) => ({ path: m.path, sha256: m.sha256, size: m.size, attempt: m.attempt, upload: m.link, expires_at: row.expires_at })), files: row.files.map((f) => ({ path: f.path, sha256: f.sha256, size: f.size, content_type: f.content_type, state: f.state, attempt: f.attempt, last_error: null })) };
}
export function details(row: ServerSiteDetails, spaces: { id: SpaceId; name: string }[], rangeUsage?: ServerUsage): SiteDetails {
  const site = row.site;
  const releases = row.recent_releases.map(release).sort((a, b) => b.number - a.number);
  const live = row.channels.find((c) => c.kind === "live");
  const liveRow = row.recent_releases.find((r) => r.id === site.live_release);
  const pending: PendingOperation[] = row.uploads.filter((u) => u.state === "collecting").map((u) => ({ id: u.id, kind: "deploy" as const, label: `Uploading ${u.file_count} files`, state: "running" as const, updated_at: u.updated_at }));
  pending.push(...releases.filter((r) => r.status === "preparing").map((r) => ({ id: r.id, kind: "prepare" as const, label: `Preparing release #${r.number}`, state: "running" as const, updated_at: r.created_at })));
  return { site: { id: site.id, space: site.space, name: site.name, slug: site.slug, default_hostname: hostname(site.default_url), status: site.status, suspended: site.suspended, draft_config: coreConfig(site.draft_config), route_revision: site.route_revision, next_release_number: site.next_release_number, config_revision: site.config_revision, retention: { keep: false, retain_until: null }, created_by: site.created_by, created_at: site.created_at, updated_at: site.updated_at, deleting_error: site.deleting_error }, space_name: spaces.find((s) => s.id === site.space)?.name ?? "Selected space", live: live ? channel(live) : null, live_release: liveRow ? release(liveRow) : null, last_release: releases[0] ?? null, release_count: site.release_count, storage_bytes: site.storage_bytes, month_egress_bytes: rangeUsage?.response_bytes ?? 0, failed_deploys: releases.filter((r) => r.status === "failed").length, domain_problem: row.domains.some((d) => d.status === "failed"), hosts: [{ hostname: hostname(site.default_url), url: site.default_url, kind: "live", active: site.status === "active" && !!site.live_release }, ...row.channels.filter((c) => c.kind === "preview").map((c) => ({ hostname: c.hostname, url: c.url, kind: "preview" as const, active: !!c.release && (!c.expires_at || c.expires_at > Date.now()) })), ...row.domains.map((d) => ({ hostname: d.hostname, url: domain(d).url, kind: "custom" as const, active: d.status === "active" }))], releases, channels: row.channels.map(channel), domains: row.domains.map(domain), pending_operations: pending, route_revision: site.route_revision, config_revision: site.config_revision };
}
const hostname = (url: string) => { try { return new URL(url).hostname; } catch { return url.replace(/^https?:\/\//, ""); } };
export const validation = (valid: { valid: boolean; errors: string[]; warnings: string[] }, config: ReleaseConfig): ConfigValidation => ({ valid: valid.valid, normalized: config, issues: [...valid.errors.map((message) => ({ path: pathOf(message), code: "server_validation" as const, message, severity: "error" as const })), ...valid.warnings.map((message) => ({ path: pathOf(message), code: "server_warning" as const, message, severity: "warning" as const }))] });
const pathOf = (message: string) => message.split(":")[0]?.replace(/\[(\d+)\]/g, ".$1") ?? "config";
export async function configDetails(call: Call, ref: SiteRef): Promise<ConfigDetails> {
  const [row, site] = await Promise.all([call("publish.config.get", { site: ref.site }, ref.space), call("publish.sites.get", { site: ref.site }, ref.space)]);
  const liveRelease = row.live_release ? site.recent_releases.find((r) => r.id === row.live_release) : undefined;
  const live = site.channels.find((c) => c.kind === "live");
  const converted = coreConfig(row.draft);
  return { draft: converted, live: row.live ? coreConfig(row.live) : null, live_release: liveRelease ? release(liveRelease) : null, live_channel: live ? channel(live) : null, config_revision: row.config_revision, validation: { valid: true, issues: [], normalized: converted } };
}
export async function releaseDetails(call: Call, ref: SiteRef, id: ReleaseId, after: string | null = null): Promise<ReleaseDetails> {
  const [row, channels] = await Promise.all([call("publish.releases.get", { site: ref.site, release: id }, ref.space), call("publish.channels.list", { site: ref.site }, ref.space)]);
  const files = after === null ? row.files : await call("publish.releases.files", { site: ref.site, release: id, after, count: 200 }, ref.space);
  const mapped = channels.map(channel);
  return { release: release(row.release), files: { items: files.map(file), next: row.release.file_count > files.length + (after ? row.files.length : 0) ? files.at(-1)?.path ?? null : null }, channels: mapped.filter((c) => c.release_id === id), live: mapped.find((c) => c.kind === "live") ?? null, prepare_progress: row.release.status === "ready" ? 1 : row.release.file_count ? row.release.prepared_files / row.release.file_count : 0 };
}
const file = (row: ServerReleaseFile): ReleaseFile => ({ path: row.path, sha256: row.sha256, size: row.size, content_type: row.content_type, compression_done: row.gzip_size !== null || row.brotli_size !== null, gzip_size: row.gzip_size, brotli_size: row.brotli_size });
export function usage(row: ServerUsage, from: number, to: number): { details: UsageDetails; analytics: import("../types.ts").AnalyticsDetails } {
  const grouped = new Map<number, typeof row.points>();
  for (const point of row.points) { const list = grouped.get(point.bucket) ?? []; list.push(point); grouped.set(point.bucket, list); }
  const series = [...grouped].sort(([a], [b]) => a - b).map(([at, points]) => ({ at, requests: sum(points, "requests"), response_bytes: sum(points, "response_bytes"), status_2xx: sum(points, "status_2xx"), status_3xx: sum(points, "status_3xx"), status_4xx: sum(points, "status_4xx"), status_5xx: sum(points, "status_5xx"), cache_hits: sum(points, "cache_hits"), complete: at + 3_600_000 <= Date.now() }));
  const totals = series.reduce((all, p) => Object.fromEntries(Object.keys(all).map((key) => [key, all[key as keyof typeof all] + Number(p[key as keyof typeof p])])) as typeof all, { requests: 0, response_bytes: 0, status_2xx: 0, status_3xx: 0, status_4xx: 0, status_5xx: 0, cache_hits: 0 });
  const month = new Date().toISOString().slice(0, 7);
  return { details: { storage_bytes: row.storage_bytes, original_bytes: row.original_bytes, gzip_bytes: row.gzip_bytes, brotli_bytes: row.brotli_bytes, reserved_bytes: row.reserved_bytes, release_count: row.release_count, current_period: month, month_egress_bytes: row.month_response_bytes, month_requests: row.month_request_count, series: series.map((p) => ({ period: new Date(p.at).toISOString().slice(0, 10), at: p.at, requests: p.requests, response_bytes: p.response_bytes, deploy_upload_bytes: row.deploy_upload_bytes, dedupe_saved_bytes: 0, complete: p.complete })) }, analytics: { from, to, timezone: "UTC", granularity: "hour", totals, series, channels: row.channels.map((c) => ({ channel: null, name: c.name, requests: c.requests, response_bytes: c.response_bytes })), aggregation_delayed: row.approximate } };
}
function sum<K extends "requests" | "response_bytes" | "status_2xx" | "status_3xx" | "status_4xx" | "status_5xx" | "cache_hits">(points: ServerUsage["points"], key: K): number { return points.reduce((n, p) => n + p[key], 0); }

/** Production-only helpers; the public facade remains stable for screens and the stateful mock. */
export async function allSites(call: Call, ref: { space?: PublishSpaceId; text?: string; status?: SiteStatus; health?: "failed" | "domain_problem"; cursor?: string; limit?: number }, spaces: { id: SpaceId; name: string }[]) {
  const overview = await call("publish.overview", {});
  const all = await Promise.all(overview.sites.map((s) => call("publish.sites.get", { site: s.id }, s.space)));
  const itemsWithUsage = await Promise.all(all.map(async (row) => {
    const usage = await call("publish.usage.get", { site: row.site.id, days: 90 }, row.site.space);
    return details(row, spaces, usage);
  }));
  let items: SiteListItem[] = itemsWithUsage;
  const text = ref.text?.toLowerCase();
  items = items.filter((s) => (!ref.space || s.site.space === ref.space) && (!ref.status || s.site.status === ref.status) && (!ref.health || (ref.health === "failed" ? !!s.failed_deploys : s.domain_problem)) && (!text || `${s.site.name} ${s.site.default_hostname}`.toLowerCase().includes(text)));
  const start = ref.cursor ? Number(ref.cursor) : 0;
  const count = Math.min(200, Math.max(1, ref.limit ?? 100));
  return { items: items.slice(start, start + count), next: start + count < items.length ? String(start + count) : null };
}
export function startParams(p: DeployStart): ServerMethods["publish.deploy.start"]["params"] {
  return { site: p.site, operation_id: p.operation_id, kind: p.kind, message: p.message ?? "", channel: p.target_channel ?? null, promote: p.promote ?? false, files: p.files ?? [], manifest_hash: p.manifest?.hash ?? null, chunk_count: p.manifest?.chunk_count ?? null };
}
export async function manifest(call: Call, ref: SiteRef, release: ReleaseId): Promise<ManifestDocument> {
  const files: ReleaseFile[] = [];
  let after: string | null = null;
  do { const page: ServerReleaseFile[] = await call("publish.releases.files", { site: ref.site, release, after, count: 500 }, ref.space); files.push(...page.map(file)); after = page.length === 500 ? page.at(-1)?.path ?? null : null; } while (after);
  const info = await call("publish.releases.get", { site: ref.site, release }, ref.space);
  return { release, manifest_hash: info.release.manifest_hash, files: files.map(({ path, sha256, size, content_type }) => ({ path, sha256, size, content_type })), download_url: null };
}
