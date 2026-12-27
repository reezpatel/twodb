import type { Host as AppHost, Id, Space, Shared, SpaceId, UploadLink } from "@twodb/app-kit/lib";
import type { Methods as PublishMethods } from "./api/client.ts";

export type { Id, SpaceId, UploadLink };
export type SiteId = Id<"SiteRow">;
export type ReleaseId = Id<"ReleaseRow">;
export type ChannelId = Id<"ChannelRow">;
export type DomainId = Id<"DomainRow">;
export type SessionId = Id<"UploadSessionRow">;
export type UserId = Id<"User">;

export type SiteStatus = "active" | "disabled" | "deleting";
export type ReleaseStatus = "preparing" | "ready" | "failed";
export type ReleaseSource = "folder" | "zip" | "api" | "config";
export type DeployKind = "folder" | "zip" | "api";
export type DeployState = "collecting" | "finalized" | "abandoned";
export type ChannelKind = "live" | "preview";
export type DomainStatus = "pending" | "verifying" | "verified" | "active" | "failed" | "removing";
export type CertificateState = "pending" | "issuing" | "active" | "failed";

/** Exactly one space. The host sends this id as the single-space RPC scope. */
export interface SiteRef {
  site: SiteId;
  space: SpaceId;
}

export interface Page<T> {
  items: T[];
  next: string | null;
}

/** Compact overview projection; sites.get returns the complete SiteDetails. */
export interface SiteListItem {
  site: SiteRow;
  space_name: string;
  hosts: HostInfo[];
  live: ChannelInfo | null;
  live_release: ReleaseRow | null;
  last_release: ReleaseRow | null;
  release_count: number;
  storage_bytes: number;
  month_egress_bytes: number;
  failed_deploys: number;
  domain_problem: boolean;
  route_revision: number;
  config_revision: number;
}

export interface ReleaseRetention {
  keep: boolean;
  retain_until: number | null;
}

export interface RedirectRule {
  id: string;
  source: string;
  destination: string;
  status: 301 | 302 | 307 | 308;
}

export interface RewriteRule {
  id: string;
  source: string;
  destination: string;
}

export interface HeaderRule {
  id: string;
  source: string;
  headers: { name: string; value: string }[];
}

export interface ReleaseConfig {
  redirects: RedirectRule[];
  rewrites: RewriteRule[];
  headers: HeaderRule[];
  clean_urls: boolean;
  trailing_slash: "preserve" | "always" | "never";
  spa_fallback: string | null;
  not_found: string | null;
}

export interface SiteRow {
  id: SiteId;
  space: SpaceId;
  name: string;
  slug: string;
  default_hostname: string;
  status: SiteStatus;
  suspended: boolean;
  draft_config: ReleaseConfig;
  route_revision: number;
  next_release_number: number;
  config_revision: number;
  retention: ReleaseRetention;
  created_by: UserId;
  created_at: number;
  updated_at: number;
  deleting_error: string | null;
}

export interface HostInfo {
  hostname: string;
  url: string;
  kind: "live" | "preview" | "custom";
  active: boolean;
}

export interface ChannelInfo {
  id: ChannelId;
  site_id: SiteId;
  name: string;
  kind: ChannelKind;
  hostname: string;
  url: string;
  release_id: ReleaseId | null;
  release_number: number | null;
  revision: number;
  expires_at: number | null;
  preview_grace_until: number | null;
  last_actor: UserId | null;
  last_actor_name: string | null;
  last_operation_key: string | null;
  created_by: UserId;
  created_by_name: string;
  created_at: number;
  updated_at: number;
}

export interface DomainVerification {
  txt_name: string;
  txt_value: string;
  cname_name: string | null;
  cname_value: string | null;
  a_values: string[];
  aaaa_values: string[];
  ownership_verified: boolean;
  route_verified: boolean;
}

export interface DomainInfo {
  id: DomainId;
  site_id: SiteId;
  hostname: string;
  url: string;
  status: DomainStatus;
  redirect_to_domain_id: DomainId | null;
  pending_claim_expires_at: number | null;
  verification: DomainVerification;
  certificate_state: CertificateState;
  certificate_expires_at: number | null;
  attempts: number;
  last_checked_at: number | null;
  next_attempt_at: number | null;
  last_error: string | null;
  created_by: UserId;
  created_at: number;
}

export interface ReleaseRow {
  id: ReleaseId;
  site_id: SiteId;
  number: number;
  status: ReleaseStatus;
  source: ReleaseSource;
  source_release_id: ReleaseId | null;
  message: string;
  config: ReleaseConfig;
  config_hash: string;
  manifest_hash: string;
  file_count: number;
  original_bytes: number;
  gzip_bytes: number;
  brotli_bytes: number;
  created_by: UserId;
  created_by_name: string;
  api_key_name: string | null;
  created_at: number;
  ready_at: number | null;
  failed_at: number | null;
  last_error: string | null;
  prepare_attempts: number;
  prepare_deadline: number;
  prepared_files: number;
  reserved_bytes: number;
  retention: ReleaseRetention;
}

export interface FileSpec {
  path: string;
  sha256: string;
  size: number;
  /** Optional client hint; the server validates it. */
  content_type?: string | null;
}

export interface ReleaseFile extends FileSpec {
  content_type: string;
  compression_done: boolean;
  gzip_size: number | null;
  brotli_size: number | null;
}

export interface ReleaseDetails {
  release: ReleaseRow;
  files: Page<ReleaseFile>;
  channels: ChannelInfo[];
  live: ChannelInfo | null;
  prepare_progress: number;
}

export interface ManifestDocument {
  release: ReleaseId;
  manifest_hash: string;
  files: FileSpec[];
  download_url: string | null;
}

export interface PendingOperation {
  id: SiteId | SessionId | ReleaseId;
  kind: "deploy" | "prepare" | "promote" | "rollback" | "delete";
  label: string;
  state: "running" | "failed";
  updated_at: number;
}

export interface SiteSummary {
  site: SiteRow;
  space_name: string;
  live: ChannelInfo | null;
  live_release: ReleaseRow | null;
  last_release: ReleaseRow | null;
  release_count: number;
  storage_bytes: number;
  month_egress_bytes: number;
  failed_deploys: number;
  domain_problem: boolean;
}

export interface SiteDetails extends SiteSummary {
  hosts: HostInfo[];
  releases: ReleaseRow[];
  channels: ChannelInfo[];
  domains: DomainInfo[];
  pending_operations: PendingOperation[];
  route_revision: number;
  config_revision: number;
}

export interface UploadInstruction {
  path: string;
  sha256: string;
  size: number;
  attempt: string;
  upload: UploadLink;
  expires_at: number;
}

export interface UploadFileState extends FileSpec {
  state: "pending" | "ready";
  attempt: string;
  last_error: string | null;
}

export interface DeploySession {
  id: SessionId;
  site_id: SiteId;
  kind: DeployKind;
  state: DeployState;
  start_operation_id: string;
  created_at: number;
  updated_at: number;
  expires_at: number;
  absolute_expires_at: number;
  manifest_complete: boolean;
  manifest_hash: string;
  file_count: number;
  original_bytes: number;
  uploaded_files: number;
  uploaded_bytes: number;
  release_id: ReleaseId | null;
  message: string;
  target_channel: ChannelId | null;
  promote: boolean;
  promotion_applied: boolean;
  last_error: string | null;
}

export interface DeploySessionDetails {
  session: DeploySession;
  missing: UploadInstruction[];
  files: UploadFileState[];
}

export interface DeployStart extends SiteRef {
  operation_id: string;
  kind: DeployKind;
  message?: string;
  target_channel?: ChannelId;
  promote?: boolean;
  files?: FileSpec[];
  manifest?: {
    hash: string;
    file_count: number;
    original_bytes: number;
    chunk_count: number;
  };
}

export interface ConfigIssue {
  path: string;
  code: string;
  message: string;
  severity: "error" | "warning";
}

export interface ConfigValidation {
  valid: boolean;
  issues: ConfigIssue[];
  normalized: ReleaseConfig;
}

export interface ConfigDetails {
  draft: ReleaseConfig;
  live: ReleaseConfig | null;
  live_release: ReleaseRow | null;
  live_channel: ChannelInfo | null;
  config_revision: number;
  validation: ConfigValidation;
}

export interface UsagePoint {
  period: string;
  at: number;
  requests: number;
  response_bytes: number;
  deploy_upload_bytes: number;
  dedupe_saved_bytes: number;
  complete: boolean;
}

export interface UsageDetails {
  storage_bytes: number;
  original_bytes: number;
  gzip_bytes: number;
  brotli_bytes: number;
  reserved_bytes: number;
  release_count: number;
  current_period: string;
  month_egress_bytes: number;
  month_requests: number;
  series: UsagePoint[];
}

export interface AnalyticsPoint {
  at: number;
  requests: number;
  response_bytes: number;
  status_2xx: number;
  status_3xx: number;
  status_4xx: number;
  status_5xx: number;
  cache_hits: number;
  complete: boolean;
}

export interface AnalyticsChannelTotal {
  channel: ChannelId | null;
  name: string;
  requests: number;
  response_bytes: number;
}

export interface AnalyticsDetails {
  from: number;
  to: number;
  timezone: "UTC";
  granularity: "hour" | "day";
  totals: Omit<AnalyticsPoint, "at" | "complete">;
  series: AnalyticsPoint[];
  channels: AnalyticsChannelTotal[];
  aggregation_delayed: boolean;
}

export interface PublishSettings {
  base_domain: string | null;
  max_sites: number;
  max_files_per_deploy: number;
  max_file_bytes: number;
  max_deploy_bytes: number;
  max_previews_per_site: number;
  max_domains_per_site: number;
  preview_expiry_options_seconds: number[];
  storage_quota_bytes: number;
  monthly_egress_quota_bytes: number;
  limits: {
    sites: number;
    files_per_release: number;
    file_bytes: number;
    release_bytes: number;
    channels: number;
    active_uploads: number;
    workspace_bytes: number;
  };
}

export interface PromotionResult {
  channel: ChannelInfo;
  release: ReleaseRow;
  previous_release_id: ReleaseId | null;
  route_revision: number;
  rollback: boolean;
}

export type Methods = Shared & { "kernel.spaces": { params: Record<string, never>; result: Space[] } } & PublishMethods;
export type Area = "sites" | "deploys" | "releases" | "channels" | "config" | "domains" | "usage";
export const AREAS: Area[] = ["sites", "deploys", "releases", "channels", "config", "domains", "usage"];
export type Host = AppHost<Methods, Area>;

export const DEFAULT_CONFIG: ReleaseConfig = {
  redirects: [],
  rewrites: [],
  headers: [],
  clean_urls: true,
  trailing_slash: "preserve",
  spa_fallback: null,
  not_found: null,
};
