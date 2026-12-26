// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  "publish.overview": { params: OverviewCall; result: Overview; error: never };
  /** Only for super admins, with a session. */
  "publish.maintenance.run": { params: RunMaintenance; result: null; error: never };
  "publish.sites.create": { params: CreateSite; result: SiteDetails; error: never };
  "publish.sites.get": { params: GetSite; result: SiteDetails; error: never };
  "publish.sites.rename": { params: RenameSite; result: SiteInfo; error: never };
  /** Only for the owner of the workspace. */
  "publish.sites.move": { params: MoveSite; result: SiteInfo; error: never };
  /** Only for the owner of the workspace. */
  "publish.sites.set_enabled": { params: SetSiteEnabled; result: SiteInfo; error: never };
  /** Only for the owner of the workspace. */
  "publish.sites.delete": { params: DeleteSite; result: null; error: never };
  "publish.deploy.start": { params: StartDeploy; result: UploadInfo; error: never };
  "publish.deploy.put_chunk": { params: PutManifestChunk; result: null; error: never };
  "publish.deploy.close_manifest": { params: CloseManifest; result: UploadInfo; error: never };
  "publish.deploy.list": { params: ListDeploys; result: UploadInfo[]; error: never };
  "publish.deploy.get": { params: GetDeploy; result: UploadInfo; error: never };
  "publish.upload.finish": { params: FinishUpload; result: UploadInfo; error: never };
  "publish.deploy.abort": { params: AbortDeploy; result: null; error: never };
  "publish.deploy.finalize": { params: FinalizeDeploy; result: ReleaseInfo; error: never };
  "publish.releases.list": { params: ListReleases; result: ReleaseInfo[]; error: never };
  "publish.releases.get": { params: GetRelease; result: ReleaseDetails; error: never };
  "publish.releases.files": { params: ReleaseFiles; result: ReleaseFileInfo[]; error: never };
  "publish.releases.delete": { params: DeleteRelease; result: null; error: never };
  "publish.releases.retry_prepare": { params: RetryRelease; result: ReleaseInfo; error: never };
  "publish.channels.list": { params: ListChannels; result: ChannelInfo[]; error: never };
  "publish.channels.create": { params: CreateChannel; result: ChannelInfo; error: never };
  "publish.channels.update": { params: UpdateChannel; result: ChannelInfo; error: never };
  "publish.channels.promote": { params: PromoteChannel; result: ChannelInfo; error: never };
  "publish.channels.delete": { params: DeleteChannel; result: null; error: never };
  "publish.config.get": { params: GetConfig; result: ConfigDetails; error: never };
  "publish.config.validate": { params: ValidateConfig; result: ConfigValidation; error: never };
  "publish.config.save_draft": { params: SaveConfig; result: ConfigDetails; error: never };
  "publish.config.apply": { params: ApplyConfig; result: ReleaseInfo; error: never };
  "publish.domains.list": { params: ListDomains; result: DomainInfo[]; error: never };
  /** Only for the owner of the workspace. */
  "publish.domains.add": { params: AddDomain; result: DomainInfo; error: never };
  /** Only for the owner of the workspace. */
  "publish.domains.verify": { params: VerifyDomain; result: DomainInfo; error: never };
  /** Only for the owner of the workspace. */
  "publish.domains.retry": { params: RetryDomain; result: DomainInfo; error: never };
  /** Only for the owner of the workspace. */
  "publish.domains.set_primary": { params: SetDomainRouting; result: DomainInfo; error: never };
  /** Only for the owner of the workspace. */
  "publish.domains.remove": { params: RemoveDomain; result: null; error: never };
  "publish.sites.retry_cleanup": { params: RetryCleanup; result: SiteDetails; error: never };
  "publish.usage.get": { params: GetUsage; result: Usage; error: never };
  "publish.settings.get": { params: GetSettings; result: PublishSettings; error: never };
  /** Only for super admins, with a session. */
  "publish.settings.update": { params: UpdateSettings; result: PublishSettings; error: never };
  /** Only for super admins, with a session. */
  "publish.sites.suspend": { params: SuspendSite; result: SiteInfo; error: never };
}

export type AbortDeploy = {
  site: Id<"Site">;
  upload: Id<"Upload">;
};

export type AddDomain = {
  hostname: string;
  operation_id: string;
  site: Id<"Site">;
};

export type ApplyConfig = {
  config: unknown;
  expected_channel_revision: number;
  expected_config_revision: number;
  operation_id: string;
  site: Id<"Site">;
  source_release: Id<"Release">;
};

export type ChannelInfo = {
  created_at: number;
  created_by: Id<"User">;
  expires_at: number | null;
  grace_until: number | null;
  hostname: string;
  id: Id<"Channel">;
  kind: string;
  name: string;
  release: Id<"Release"> | null;
  release_number: number | null;
  revision: number;
  site: Id<"Site">;
  updated_at: number;
  url: string;
};

export type ChannelUsage = {
  name: string;
  requests: number;
  response_bytes: number;
};

export type CloseManifest = {
  site: Id<"Site">;
  upload: Id<"Upload">;
};

export type ConfigDetails = {
  config_revision: number;
  draft: unknown;
  live: unknown;
  live_release: Id<"Release"> | null;
};

export type ConfigValidation = {
  errors: string[];
  valid: boolean;
  warnings: string[];
};

export type CreateChannel = {
  expires_at: number;
  name: string;
  operation_id: string;
  site: Id<"Site">;
};

export type CreateSite = {
  name: string;
  operation_id: string;
  slug?: string | null;
  space: Id<"Space">;
};

export type DeleteChannel = {
  channel: Id<"Channel">;
  expected_revision: number;
  site: Id<"Site">;
};

export type DeleteRelease = {
  expected_created_at: number;
  expected_manifest_hash: string;
  release: Id<"Release">;
  site: Id<"Site">;
};

export type DeleteSite = {
  expected_revision: number;
  name: string;
  site: Id<"Site">;
};

export type DomainInfo = {
  attempts: number;
  certificate_expires_at: number | null;
  certificate_state: string;
  cname_target: string;
  created_at: number;
  created_by: Id<"User">;
  hostname: string;
  id: Id<"Domain">;
  last_checked_at: number | null;
  last_error: string | null;
  next_attempt_at: number | null;
  ownership_verified: boolean;
  pending_expires_at: number | null;
  redirect_to: Id<"Domain"> | null;
  route_verified: boolean;
  site: Id<"Site">;
  status: string;
  txt_name: string;
  txt_value: string;
};

export type FileSpec = {
  content_type?: string | null;
  path: string;
  sha256: string;
  size: number;
};

export type FinalizeDeploy = {
  finalize_key: string;
  site: Id<"Site">;
  upload: Id<"Upload">;
};

export type FinishUpload = {
  attempt: string;
  path: string;
  site: Id<"Site">;
  upload: Id<"Upload">;
};

export type GetConfig = {
  site: Id<"Site">;
};

export type GetDeploy = {
  site: Id<"Site">;
  upload: Id<"Upload">;
};

export type GetRelease = {
  release: Id<"Release">;
  site: Id<"Site">;
};

export type GetSettings = Record<string, never>;

export type GetSite = {
  site: Id<"Site">;
};

export type GetUsage = {
  days: number;
  site?: Id<"Site"> | null;
};

export type Limits = {
  active_uploads: number;
  channels: number;
  file_bytes: number;
  files_per_release: number;
  release_bytes: number;
  sites: number;
  workspace_bytes: number;
};

export type ListChannels = {
  site: Id<"Site">;
};

export type ListDeploys = {
  site: Id<"Site">;
};

export type ListDomains = {
  site: Id<"Site">;
};

export type ListReleases = {
  after?: string | null;
  count: number;
  site: Id<"Site">;
};

export type MoveSite = {
  expected_revision: number;
  site: Id<"Site">;
  source_space: Id<"Space">;
  target_space: Id<"Space">;
};

export type Overview = {
  base_domain: string | null;
  can_manage_domains: boolean;
  limits: Limits;
  requests_30d: number;
  response_bytes_30d: number;
  sites: SiteInfo[];
  storage_bytes: number;
};

export type OverviewCall = Record<string, never>;

export type PromoteChannel = {
  channel: Id<"Channel">;
  expected_revision: number;
  operation_id: string;
  release: Id<"Release">;
  rollback: boolean;
  site: Id<"Site">;
};

export type PublishSettings = {
  base_domain: string | null;
  limits: Limits;
};

export type PutManifestChunk = {
  files: FileSpec[];
  hash: string;
  index: number;
  site: Id<"Site">;
  upload: Id<"Upload">;
};

export type ReleaseDetails = {
  files: ReleaseFileInfo[];
  release: ReleaseInfo;
};

export type ReleaseFileInfo = {
  brotli_size: number | null;
  content_type: string;
  gzip_size: number | null;
  path: string;
  sha256: string;
  size: number;
};

export type ReleaseFiles = {
  after?: string | null;
  count: number;
  release: Id<"Release">;
  site: Id<"Site">;
};

export type ReleaseInfo = {
  api_key_name: string | null;
  brotli_bytes: number;
  channels: string[];
  config: unknown;
  config_hash: string;
  created_at: number;
  created_by: Id<"User">;
  created_by_name: string;
  error: string | null;
  failed_at: number | null;
  file_count: number;
  gzip_bytes: number;
  id: Id<"Release">;
  manifest_hash: string;
  message: string;
  number: number;
  original_bytes: number;
  prepare_attempts: number;
  prepared_files: number;
  promotion_applied: boolean;
  promotion_error: string | null;
  protected: boolean;
  ready_at: number | null;
  site: Id<"Site">;
  source: string;
  source_release: Id<"Release"> | null;
  status: string;
};

export type RemoveDomain = {
  domain: Id<"Domain">;
  site: Id<"Site">;
};

export type RenameSite = {
  expected_revision: number;
  name: string;
  site: Id<"Site">;
};

export type RetryCleanup = {
  site: Id<"Site">;
};

export type RetryDomain = {
  domain: Id<"Domain">;
  operation_id: string;
  site: Id<"Site">;
};

export type RetryRelease = {
  release: Id<"Release">;
  site: Id<"Site">;
};

export type RunMaintenance = Record<string, never>;

export type SaveConfig = {
  config: unknown;
  expected_revision: number;
  site: Id<"Site">;
};

export type SetDomainRouting = {
  domain: Id<"Domain">;
  redirect_to?: Id<"Domain"> | null;
  site: Id<"Site">;
};

export type SetSiteEnabled = {
  enabled: boolean;
  expected_revision: number;
  site: Id<"Site">;
};

export type SiteDetails = {
  channels: ChannelInfo[];
  domains: DomainInfo[];
  recent_releases: ReleaseInfo[];
  site: SiteInfo;
  uploads: UploadInfo[];
};

export type SiteInfo = {
  config_revision: number;
  created_at: number;
  created_by: Id<"User">;
  default_url: string;
  deleting_error: string | null;
  draft_config: unknown;
  id: Id<"Site">;
  live_number: number | null;
  live_release: Id<"Release"> | null;
  name: string;
  next_release_number: number;
  release_count: number;
  route_revision: number;
  slug: string;
  space: Id<"Space">;
  status: string;
  storage_bytes: number;
  suspended: boolean;
  updated_at: number;
};

export type StartDeploy = {
  channel?: Id<"Channel"> | null;
  chunk_count?: number | null;
  files: FileSpec[];
  kind: string;
  manifest_hash?: string | null;
  message: string;
  operation_id: string;
  promote: boolean;
  site: Id<"Site">;
};

export type SuspendSite = {
  site: Id<"Site">;
  suspended: boolean;
};

export type UpdateChannel = {
  channel: Id<"Channel">;
  expected_revision: number;
  expires_at: number;
  site: Id<"Site">;
};

export type UpdateSettings = {
  base_domain?: string | null;
  limits: Limits;
};

export type UploadFileInfo = {
  attempt: string;
  content_type: string;
  path: string;
  sha256: string;
  size: number;
  state: string;
};

export type UploadInfo = {
  channel: Id<"Channel"> | null;
  created_at: number;
  error: string | null;
  expires_at: number;
  file_count: number;
  files: UploadFileInfo[];
  id: Id<"Upload">;
  kind: string;
  manifest_complete: boolean;
  manifest_hash: string;
  message: string;
  missing: UploadInstruction[];
  operation_id: string;
  original_bytes: number;
  promote: boolean;
  release: Id<"Release"> | null;
  site: Id<"Site">;
  state: string;
  updated_at: number;
  uploaded_bytes: number;
  uploaded_files: number;
};

export type UploadInstruction = {
  attempt: string;
  link: UploadLink;
  path: string;
  sha256: string;
  size: number;
};

/** Where and how to send a file: a `PUT` to `url` with exactly these headers. */
export type UploadLink = {
  headers: ([string, string])[];
  url: string;
};

export type Usage = {
  approximate: boolean;
  brotli_bytes: number;
  channels: ChannelUsage[];
  deploy_upload_bytes: number;
  gzip_bytes: number;
  month_request_count: number;
  month_response_bytes: number;
  original_bytes: number;
  points: UsagePoint[];
  release_count: number;
  request_count: number;
  reserved_bytes: number;
  response_bytes: number;
  site: Id<"Site"> | null;
  storage_bytes: number;
  unique_object_bytes: number;
};

export type UsagePoint = {
  bucket: number;
  cache_hits: number;
  requests: number;
  response_bytes: number;
  status_2xx: number;
  status_3xx: number;
  status_4xx: number;
  status_5xx: number;
};

export type ValidateConfig = {
  config: unknown;
  release?: Id<"Release"> | null;
  site: Id<"Site">;
};

export type VerifyDomain = {
  domain: Id<"Domain">;
  site: Id<"Site">;
};
