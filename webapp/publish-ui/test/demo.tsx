import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HostProvider, ToastProvider } from "@twodb/app-kit";
import type { PublishClient } from "@twodb/publish-ui";
import { DEFAULT_CONFIG, type AnalyticsDetails, type ChannelInfo, type DomainInfo, type Host, type PublishSettings, type ReleaseDetails, type ReleaseRow, type SiteDetails, type SiteListItem, type UsageDetails } from "@twodb/publish-ui";
import { PublishFixture } from "./context.tsx";
import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router";
import "@twodb/blocks/styles.css";

const now = Date.now();
const space = "space-product" as SiteDetails["site"]["space"];
const siteId = "site-northstar" as SiteDetails["site"]["id"];
const releaseId = "release-12" as ReleaseRow["id"];
const liveId = "channel-live" as ChannelInfo["id"];
const previewId = "channel-preview" as ChannelInfo["id"];
const actor = "user-avery" as ReleaseRow["created_by"];
const config = { ...DEFAULT_CONFIG, redirects: [{ id: "redirect-docs", source: "/docs", destination: "/documentation/", status: 308 as const }], not_found: "/404.html" };
const baseRelease: ReleaseRow = {
  id: releaseId, site_id: siteId, number: 12, status: "ready", source: "folder", source_release_id: null,
  message: "Latest production build", config, config_hash: "b".repeat(64), manifest_hash: "a".repeat(64),
  file_count: 3, original_bytes: 4096, gzip_bytes: 1800, brotli_bytes: 1500, created_by: actor,
  created_by_name: "Avery Stone", api_key_name: null, created_at: now - 86_400_000, ready_at: now - 86_300_000,
  failed_at: null, last_error: null, prepare_attempts: 1, prepare_deadline: now + 86_400_000,
  prepared_files: 3, reserved_bytes: 0, retention: { keep: false, retain_until: null },
};
const failedRelease: ReleaseRow = { ...baseRelease, id: "release-11" as ReleaseRow["id"], number: 11, status: "failed", source: "zip", message: "Preparation needs attention", created_at: now - 172_800_000, ready_at: null, failed_at: now - 172_700_000, last_error: "The preparation deadline elapsed. Uploaded files are intact.", retention: { keep: true, retain_until: null } };
const live: ChannelInfo = {
  id: liveId, site_id: siteId, name: "live", kind: "live", hostname: "northstar.publish.example.com",
  url: "https://northstar.publish.example.com", release_id: releaseId, release_number: 12, revision: 4,
  expires_at: null, preview_grace_until: null, last_actor: actor, last_actor_name: "Avery Stone", last_operation_key: null,
  created_by: actor, created_by_name: "Avery Stone", created_at: now - 2_592_000_000, updated_at: now - 3_600_000,
};
const preview: ChannelInfo = { ...live, id: previewId, name: "design-review", kind: "preview", hostname: "design-review--northstar.publish.example.com", url: "https://design-review--northstar.publish.example.com", revision: 2, expires_at: now + 259_200_000, preview_grace_until: now + 345_600_000, created_by_name: "Mika Chen" };
const domain: DomainInfo = {
  id: "domain-northstar" as DomainInfo["id"], site_id: siteId, hostname: "www.northstar-with-a-deliberately-long-hostname.example.com",
  url: "https://www.northstar-with-a-deliberately-long-hostname.example.com", status: "active", redirect_to_domain_id: null,
  pending_claim_expires_at: null, verification: { txt_name: "_twodb-publish.www.northstar-with-a-deliberately-long-hostname.example.com", txt_value: "twodb-publish-proof=0123456789abcdef0123456789abcdef", cname_name: "www.northstar-with-a-deliberately-long-hostname.example.com", cname_value: "northstar.publish.example.com", a_values: [], aaaa_values: [], ownership_verified: true, route_verified: true },
  certificate_state: "active", certificate_expires_at: now + 6_220_800_000, attempts: 1, last_checked_at: now - 3_600_000, next_attempt_at: null, last_error: null, created_by: actor, created_at: now - 2_592_000_000,
};
const details: SiteDetails = {
  site: { id: siteId, space, name: "Northstar documentation with a complete site name", slug: "northstar", default_hostname: "northstar.publish.example.com", status: "active", suspended: false, draft_config: config, route_revision: 14, next_release_number: 13, config_revision: 3, retention: { keep: false, retain_until: null }, created_by: actor, created_at: now - 2_592_000_000, updated_at: now - 3_600_000, deleting_error: null },
  space_name: "Product", live, live_release: baseRelease, last_release: baseRelease, release_count: 12,
  storage_bytes: 18_420_110, month_egress_bytes: 84_200_000_000, failed_deploys: 1, domain_problem: false,
  hosts: [{ hostname: live.hostname, url: live.url, kind: "live", active: true }, { hostname: domain.hostname, url: domain.url, kind: "custom", active: true }],
  releases: [baseRelease, failedRelease], channels: [live, preview], domains: [domain], pending_operations: [], route_revision: 14, config_revision: 3,
};
const listItem: SiteListItem = { site: details.site, space_name: details.space_name, hosts: details.hosts, live, live_release: baseRelease, last_release: baseRelease, release_count: 12, storage_bytes: details.storage_bytes, month_egress_bytes: details.month_egress_bytes, failed_deploys: 1, domain_problem: false, route_revision: 14, config_revision: 3 };
const files = [
  { path: "/index.html", sha256: "c".repeat(64), size: 2048, content_type: "text/html", compression_done: true, gzip_size: 1000, brotli_size: 900 },
  { path: "/assets/app-with-a-long-content-addressed-name.js", sha256: "d".repeat(64), size: 1024, content_type: "text/javascript", compression_done: true, gzip_size: 500, brotli_size: 400 },
  { path: "/assets/site.css", sha256: "e".repeat(64), size: 1024, content_type: "text/css", compression_done: true, gzip_size: 300, brotli_size: 200 },
];
const releaseDetails: ReleaseDetails = { release: baseRelease, files: { items: files, next: null }, channels: [live, preview], live, prepare_progress: 1 };
const points = Array.from({ length: 7 }, (_, index) => ({ at: now - (6 - index) * 86_400_000, requests: 1200 + index * 137, response_bytes: 2_000_000 + index * 100_000, status_2xx: 1100 + index * 120, status_3xx: 70, status_4xx: 25, status_5xx: 5, cache_hits: 800 + index * 80, complete: index < 6 }));
const totals = points.reduce((all, point) => ({ requests: all.requests + point.requests, response_bytes: all.response_bytes + point.response_bytes, status_2xx: all.status_2xx + point.status_2xx, status_3xx: all.status_3xx + point.status_3xx, status_4xx: all.status_4xx + point.status_4xx, status_5xx: all.status_5xx + point.status_5xx, cache_hits: all.cache_hits + point.cache_hits }), { requests: 0, response_bytes: 0, status_2xx: 0, status_3xx: 0, status_4xx: 0, status_5xx: 0, cache_hits: 0 });
const analytics: AnalyticsDetails = { from: now - 7 * 86_400_000, to: now, timezone: "UTC", granularity: "day", totals, series: points, channels: [{ channel: liveId, name: "Live", requests: totals.requests, response_bytes: totals.response_bytes }], aggregation_delayed: false };
const usage: UsageDetails = { storage_bytes: details.storage_bytes, original_bytes: 12_000_000, gzip_bytes: 4_000_000, brotli_bytes: 2_420_110, reserved_bytes: 0, release_count: 12, current_period: "2026-12", month_egress_bytes: details.month_egress_bytes, month_requests: totals.requests, series: points.map((point) => ({ ...point, period: new Date(point.at).toISOString().slice(0, 10), deploy_upload_bytes: 1000, dedupe_saved_bytes: 200 })) };
const settings: PublishSettings = { base_domain: "publish.example.com", limits: { sites: 100, files_per_release: 20_000, file_bytes: 104_857_600, release_bytes: 1_073_741_824, channels: 20, active_uploads: 5, workspace_bytes: 53_687_091_200 } };
const clone = <T,>(value: T): T => structuredClone(value);
const ok = async <T,>(value: T): Promise<T> => clone(value);
const unexpected = async (): Promise<never> => { throw new Error("This browser fixture does not implement that mutation."); };

// The browser test owns its facade fixture. It does not use or alter api/mock.ts.
const client = {
  sites: {
    list: async ({ text, status, health }: { text?: string; status?: string; health?: string }) => ({ items: !text || `${details.site.name} ${details.site.default_hostname}`.toLowerCase().includes(text.toLowerCase()) ? (!status || status === details.site.status) && (health !== "failed" || details.failed_deploys > 0) && (health !== "domain_problem" || details.domain_problem) ? [clone(listItem)] : [] : [], next: null }),
    get: async () => ok(details), create: unexpected, rename: unexpected, moveSpace: unexpected, setEnabled: unexpected, delete: unexpected, retryCleanup: unexpected,
  },
  releases: {
    list: async (_ref: unknown, status?: string) => ({ items: details.releases.filter((release) => !status || release.status === status).map(clone), next: null }),
    get: async (_ref: unknown, id: string) => ok(id === failedRelease.id ? { ...releaseDetails, release: failedRelease, channels: [] } : releaseDetails),
    manifest: async () => ({ release: releaseId, manifest_hash: baseRelease.manifest_hash, files, download_url: null }), delete: unexpected, retryPrepare: unexpected,
  },
  channels: { list: async () => ok(details.channels), create: unexpected, update: unexpected, promote: unexpected, rollback: unexpected, delete: unexpected },
  config: {
    get: async () => ({ draft: config, live: config, live_release: baseRelease, live_channel: live, config_revision: 3, validation: { valid: true, issues: [], normalized: config } }),
    validate: async () => ({ valid: true, issues: [], normalized: config }), saveDraft: unexpected, apply: unexpected,
  },
  domains: { list: async () => ok(details.domains), add: unexpected, verify: unexpected, retry: unexpected, setPrimary: unexpected, remove: unexpected },
  usage: { get: async () => ok(usage), analytics: async () => ok(analytics) },
  deploy: { list: async () => ({ items: [], next: null }), get: unexpected, start: unexpected, putChunk: unexpected, closeManifest: unexpected, finish: unexpected, abort: unexpected, finalize: unexpected },
  settings: { get: async () => ok(settings), update: unexpected },
  call: unexpected,
} as unknown as PublishClient;

const host = {
  call: unexpected, canWorkOffline: false, stream: unexpected, onChange: () => () => {},
  openFile: () => {}, readFile: async () => new Blob(), sendFile: unexpected,
  openPage: (url: string) => { window.open(url, "_blank", "noopener,noreferrer"); },
} as unknown as Host;
// Render the real shell and pages against deterministic typed view models.
const query = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={query}><HashRouter><HostProvider host={host}><ToastProvider><PublishFixture value={{ host, client, base: "", me: { is_owner: true, name: "Avery Stone", super_admin: false } as never, spaces: [{ id: space, name: "Product" }], allSpaces: [{ id: space, name: "Product" }] }} /></ToastProvider></HostProvider></HashRouter></QueryClientProvider>,
);
