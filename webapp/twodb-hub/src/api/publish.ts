// Written by `twodb types`. Do not edit.
import type { Id } from "./client.ts";

/** Can be called from outside. */
export interface Methods {
  /** All websites in the selected spaces with their address, state and storage, the traffic of the last 30 days, and the limits of the workspace. Begin here for the ids of sites. */
  "publish.overview": { params: OverviewCall; result: Overview; error: never };
  /** Runs the regular clean-up of Publish now. Only for super admins, with a session. */
  "publish.maintenance.run": { params: RunMaintenance; result: null; error: never };
  /** Creates an empty website with its address. It shows something only after files are deployed to it. */
  "publish.sites.create": { params: CreateSite; result: SiteDetails; error: never };
  /** One website with its channels, domains, releases and newest uploads. Select its space. */
  "publish.sites.get": { params: GetSite; result: SiteDetails; error: never };
  /** Changes the name of a website. Its address stays. */
  "publish.sites.rename": { params: RenameSite; result: SiteInfo; error: never };
  /** Moves a website to another space. Both spaces have to be selected. Only for the owner of the workspace. */
  "publish.sites.move": { params: MoveSite; result: SiteInfo; error: never };
  /** Switches a website on or off. Nothing is deleted. Only for the owner of the workspace. */
  "publish.sites.set_enabled": { params: SetSiteEnabled; result: SiteInfo; error: never };
  /** Deletes a website with all releases, previews and domains. Cannot be undone. Only for the owner of the workspace. */
  "publish.sites.delete": { params: DeleteSite; result: null; error: never };
  /** For apps: starts an upload of files for a new release, and gives links for sending those that the server does not have. */
  "publish.deploy.start": { params: StartDeploy; result: UploadInfo; error: never };
  /** For apps: sends one part of a long list of files, before `publish.deploy.close_manifest`. */
  "publish.deploy.put_chunk": { params: PutManifestChunk; result: null; error: never };
  /** For apps: checks that all parts of the list of files are there, and gives the links for sending the files. */
  "publish.deploy.close_manifest": { params: CloseManifest; result: UploadInfo; error: never };
  /** The uploads of a website with their state, also those that are not finished. */
  "publish.deploy.list": { params: ListDeploys; result: UploadInfo[]; error: never };
  /** One upload of a website: how far it is, and which files are missing. */
  "publish.deploy.get": { params: GetDeploy; result: UploadInfo; error: never };
  /** For apps: checks a file that was sent to its link. */
  "publish.upload.finish": { params: FinishUpload; result: UploadInfo; error: never };
  /** Gives up an upload that is not finished. What is published stays as it is. */
  "publish.deploy.abort": { params: AbortDeploy; result: null; error: never };
  /** For apps: makes a release from an upload when all files are there. It is prepared in the background; `publish.releases.get` tells when it is ready. */
  "publish.deploy.finalize": { params: FinalizeDeploy; result: ReleaseInfo; error: never };
  /** The releases of a website, the newest first, with their state and the channels that show them. */
  "publish.releases.list": { params: ListReleases; result: ReleaseInfo[]; error: never };
  /** One release of a website with its state, settings and first 500 files. */
  "publish.releases.get": { params: GetRelease; result: ReleaseDetails; error: never };
  /** The files of a release, sorted by path. */
  "publish.releases.files": { params: ReleaseFiles; result: ReleaseFileInfo[]; error: never };
  /** Deletes a release with its files. Cannot be undone. Not possible while a channel shows it or it is being prepared. */
  "publish.releases.delete": { params: DeleteRelease; result: null; error: never };
  /** Prepares a release again that has failed. It works in the background; `publish.releases.get` tells when it is ready. */
  "publish.releases.retry_prepare": { params: RetryRelease; result: ReleaseInfo; error: never };
  /** The channels of a website: live and its previews, with their address and the release they show. */
  "publish.channels.list": { params: ListChannels; result: ChannelInfo[]; error: never };
  /** Creates a preview of a website with an address of its own. Choose what it shows with `publish.channels.promote`. */
  "publish.channels.create": { params: CreateChannel; result: ChannelInfo; error: never };
  /** Changes when a preview ends. Not for the live channel. */
  "publish.channels.update": { params: UpdateChannel; result: ChannelInfo; error: never };
  /** Shows a release on a channel. On the live channel, everybody sees it at once. For going back, give an older release. */
  "publish.channels.promote": { params: PromoteChannel; result: ChannelInfo; error: never };
  /** Deletes a preview. Its address stops working, the release stays. The live channel cannot be deleted. */
  "publish.channels.delete": { params: DeleteChannel; result: null; error: never };
  /** The settings of a website, such as redirects, rewrites and headers: the draft, and what is live. */
  "publish.config.get": { params: GetConfig; result: ConfigDetails; error: never };
  /** Checks settings for a website without saving them. Give a release as well, as some settings need certain files. */
  "publish.config.validate": { params: ValidateConfig; result: ConfigValidation; error: never };
  /** Saves settings of a website as a draft. They are used by the next release; for the live one use `publish.config.apply`. */
  "publish.config.save_draft": { params: SaveConfig; result: ConfigDetails; error: never };
  /** Uses new settings on the live website: makes a release with the same files, which goes live as soon as it is ready. */
  "publish.config.apply": { params: ApplyConfig; result: ReleaseInfo; error: never };
  /** The own domains of a website with their state, and the DNS records they need. */
  "publish.domains.list": { params: ListDomains; result: DomainInfo[]; error: never };
  /** Adds an own domain to a website. Then set the DNS records from the reply, and call `publish.domains.verify`. Only for the owner of the workspace. */
  "publish.domains.add": { params: AddDomain; result: DomainInfo; error: never };
  /** Checks the DNS records of a domain and gets its certificate. Only for the owner of the workspace. */
  "publish.domains.verify": { params: VerifyDomain; result: DomainInfo; error: never };
  /** Makes a domain that failed ready to be verified again. It may need a new DNS record, see the reply. Only for the owner of the workspace. */
  "publish.domains.retry": { params: RetryDomain; result: DomainInfo; error: never };
  /** Makes a domain show the website itself, or send visitors on to another domain of the same website. Only for the owner of the workspace. */
  "publish.domains.set_primary": { params: SetDomainRouting; result: DomainInfo; error: never };
  /** Removes a domain from a website. The address stops working. Only for the owner of the workspace. */
  "publish.domains.remove": { params: RemoveDomain; result: null; error: never };
  /** Tries again to delete a website whose deletion got stuck. Does nothing for other websites. */
  "publish.sites.retry_cleanup": { params: RetryCleanup; result: SiteDetails; error: never };
  /** Storage, requests and traffic of one website, or of all in the selected spaces. */
  "publish.usage.get": { params: GetUsage; result: Usage; error: never };
  /** The domain under which websites get their addresses, and the limits of the workspace. */
  "publish.settings.get": { params: GetSettings; result: PublishSettings; error: never };
  /** Changes the limits for websites. The domain cannot be changed here. Only for super admins, with a session. */
  "publish.settings.update": { params: UpdateSettings; result: PublishSettings; error: never };
  /** Blocks a website, or allows it again. While it is blocked, its owner cannot switch it on. Only for super admins, with a session. */
  "publish.sites.suspend": { params: SuspendSite; result: SiteInfo; error: never };
}

/** Gives up an upload that is not finished. What is published stays as it is. */
export type AbortDeploy = {
  site: Id<"Site">;
  upload: Id<"Upload">;
};

/** Adds an own domain to a website. Then set the DNS records from the reply, and call `publish.domains.verify`. */
export type AddDomain = {
  hostname: string;
  operation_id: string;
  site: Id<"Site">;
};

/** Uses new settings on the live website: makes a release with the same files, which goes live as soon as it is ready. */
export type ApplyConfig = {
  /** All of it. Also becomes the draft. */
  config: unknown;
  /** `revision` of the live channel. */
  expected_channel_revision: number;
  /** `config_revision` of `publish.config.get`. */
  expected_config_revision: number;
  /** Made by the caller, 8 to 128 letters, digits, `-` or `_`. The same one again does nothing new, so trying again is safe. */
  operation_id: string;
  site: Id<"Site">;
  /** The one that is live now. */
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

/** For apps: checks that all parts of the list of files are there, and gives the links for sending the files. */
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

/** Creates a preview of a website with an address of its own. Choose what it shows with `publish.channels.promote`. */
export type CreateChannel = {
  /** In milliseconds since 1970, one hour to 30 days from now. */
  expires_at: number;
  /** Up to 21 small letters, digits and `-`. Part of the address. */
  name: string;
  /** Made by the caller, 8 to 128 letters, digits, `-` or `_`. The same one again does nothing new, so trying again is safe. */
  operation_id: string;
  site: Id<"Site">;
};

/** Creates an empty website with its address. It shows something only after files are deployed to it. */
export type CreateSite = {
  name: string;
  /** Made by the caller, 8 to 128 letters, digits, `-` or `_`. The same one again does nothing new, so trying again is safe. */
  operation_id: string;
  /** The start of its address: small letters, digits and `-`. Made from the name if left out. */
  slug?: string | null;
  /** One of the selected spaces. */
  space: Id<"Space">;
};

/** Deletes a preview. Its address stops working, the release stays. The live channel cannot be deleted. */
export type DeleteChannel = {
  channel: Id<"Channel">;
  /** `revision` of the channel. If it changed since, nothing is done. */
  expected_revision: number;
  site: Id<"Site">;
};

/** Deletes a release with its files. Cannot be undone. Not possible while a channel shows it or it is being prepared. */
export type DeleteRelease = {
  /** `created_at` of the release, to be sure it is the right one. */
  expected_created_at: number;
  /** `manifest_hash` of the release. */
  expected_manifest_hash: string;
  release: Id<"Release">;
  site: Id<"Site">;
};

/** Deletes a website with all releases, previews and domains. Cannot be undone. */
export type DeleteSite = {
  /** `route_revision` of the site. If somebody changed it since, nothing is done. */
  expected_revision: number;
  /** The exact name of the site, to be sure. */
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

/** For apps: makes a release from an upload when all files are there. It is prepared in the background; `publish.releases.get` tells when it is ready. */
export type FinalizeDeploy = {
  /** Made by the caller, 8 to 128 letters, digits, `-` or `_`. The same one again does nothing new, so trying again is safe. */
  finalize_key: string;
  site: Id<"Site">;
  upload: Id<"Upload">;
};

/** For apps: checks a file that was sent to its link. */
export type FinishUpload = {
  /** From the upload, with the link. */
  attempt: string;
  path: string;
  site: Id<"Site">;
  upload: Id<"Upload">;
};

/** The settings of a website, such as redirects, rewrites and headers: the draft, and what is live. */
export type GetConfig = {
  site: Id<"Site">;
};

/** One upload of a website: how far it is, and which files are missing. */
export type GetDeploy = {
  site: Id<"Site">;
  upload: Id<"Upload">;
};

/** One release of a website with its state, settings and first 500 files. */
export type GetRelease = {
  release: Id<"Release">;
  site: Id<"Site">;
};

/** The domain under which websites get their addresses, and the limits of the workspace. */
export type GetSettings = Record<string, never>;

/** One website with its channels, domains, releases and newest uploads. Select its space. */
export type GetSite = {
  site: Id<"Site">;
};

/** Storage, requests and traffic of one website, or of all in the selected spaces. */
export type GetUsage = {
  /** 1 to 90. */
  days: number;
  /** Without one, all of them. */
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

/** The channels of a website: live and its previews, with their address and the release they show. */
export type ListChannels = {
  site: Id<"Site">;
};

/** The uploads of a website with their state, also those that are not finished. */
export type ListDeploys = {
  site: Id<"Site">;
};

/** The own domains of a website with their state, and the DNS records they need. */
export type ListDomains = {
  site: Id<"Site">;
};

/** The releases of a website, the newest first, with their state and the channels that show them. */
export type ListReleases = {
  /** The number of the last release of the page before. */
  after?: string | null;
  /** 1 to 200. */
  count: number;
  site: Id<"Site">;
};

/** Moves a website to another space. Both spaces have to be selected. */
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

/** All websites in the selected spaces with their address, state and storage, the traffic of the last 30 days, and the limits of the workspace. Begin here for the ids of sites. */
export type OverviewCall = Record<string, never>;

/** Shows a release on a channel. On the live channel, everybody sees it at once. For going back, give an older release. */
export type PromoteChannel = {
  /** From `publish.channels.list`. */
  channel: Id<"Channel">;
  /** `revision` of the channel. If it changed since, nothing is done. */
  expected_revision: number;
  /** Made by the caller, 8 to 128 letters, digits, `-` or `_`. The same one again does nothing new, so trying again is safe. */
  operation_id: string;
  /** One that is ready, from `publish.releases.list`. */
  release: Id<"Release">;
  /** Notes that it goes back to an older release. It does the same. */
  rollback: boolean;
  site: Id<"Site">;
};

export type PublishSettings = {
  base_domain: string | null;
  limits: Limits;
};

/** For apps: sends one part of a long list of files, before `publish.deploy.close_manifest`. */
export type PutManifestChunk = {
  files: FileSpec[];
  hash: string;
  /** From 0. */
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

/** The files of a release, sorted by path. */
export type ReleaseFiles = {
  /** The last path of the page before. */
  after?: string | null;
  /** 1 to 500. */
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

/** Removes a domain from a website. The address stops working. */
export type RemoveDomain = {
  domain: Id<"Domain">;
  site: Id<"Site">;
};

/** Changes the name of a website. Its address stays. */
export type RenameSite = {
  /** `route_revision` of the site. If somebody changed it since, nothing is done. */
  expected_revision: number;
  name: string;
  site: Id<"Site">;
};

/** Tries again to delete a website whose deletion got stuck. Does nothing for other websites. */
export type RetryCleanup = {
  site: Id<"Site">;
};

/** Makes a domain that failed ready to be verified again. It may need a new DNS record, see the reply. */
export type RetryDomain = {
  domain: Id<"Domain">;
  operation_id: string;
  site: Id<"Site">;
};

/** Prepares a release again that has failed. It works in the background; `publish.releases.get` tells when it is ready. */
export type RetryRelease = {
  release: Id<"Release">;
  site: Id<"Site">;
};

/** Runs the regular clean-up of Publish now. */
export type RunMaintenance = Record<string, never>;

/** Saves settings of a website as a draft. They are used by the next release; for the live one use `publish.config.apply`. */
export type SaveConfig = {
  /** All of it. Replaces the draft. */
  config: unknown;
  /** `config_revision` of `publish.config.get`. If it changed since, nothing is saved. */
  expected_revision: number;
  site: Id<"Site">;
};

/** Makes a domain show the website itself, or send visitors on to another domain of the same website. */
export type SetDomainRouting = {
  domain: Id<"Domain">;
  redirect_to?: Id<"Domain"> | null;
  site: Id<"Site">;
};

/** Switches a website on or off. Nothing is deleted. */
export type SetSiteEnabled = {
  enabled: boolean;
  /** `route_revision` of the site. If somebody changed it since, nothing is done. */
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

/** For apps: starts an upload of files for a new release, and gives links for sending those that the server does not have. */
export type StartDeploy = {
  channel?: Id<"Channel"> | null;
  chunk_count?: number | null;
  /** At most 500. For more, leave it empty and send chunks. */
  files: FileSpec[];
  /** folder, zip, api */
  kind: string;
  /** Only with chunks. */
  manifest_hash?: string | null;
  message: string;
  /** Made by the caller, 8 to 128 letters, digits, `-` or `_`. The same one again does nothing new, so trying again is safe. */
  operation_id: string;
  /** Shows the release as soon as it is ready, on `channel` or else live. */
  promote: boolean;
  site: Id<"Site">;
};

/** Blocks a website, or allows it again. While it is blocked, its owner cannot switch it on. */
export type SuspendSite = {
  site: Id<"Site">;
  suspended: boolean;
};

/** Changes when a preview ends. Not for the live channel. */
export type UpdateChannel = {
  channel: Id<"Channel">;
  /** `revision` of the channel. If it changed since, nothing is done. */
  expected_revision: number;
  /** In milliseconds since 1970, one hour to 30 days from now. */
  expires_at: number;
  site: Id<"Site">;
};

/** Changes the limits for websites. The domain cannot be changed here. */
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

/** Checks settings for a website without saving them. Give a release as well, as some settings need certain files. */
export type ValidateConfig = {
  /** All of it, as `publish.config.get` gives it. */
  config: unknown;
  release?: Id<"Release"> | null;
  site: Id<"Site">;
};

/** Checks the DNS records of a domain and gets its certificate. */
export type VerifyDomain = {
  domain: Id<"Domain">;
  site: Id<"Site">;
};
