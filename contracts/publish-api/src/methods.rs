use crate::*;
use serde_json::Value;
use twodb_contract::prelude::*;

macro_rules! gives { ($($t:ty => $o:ty),* $(,)?) => { $(impl Returns for $t { type Output = $o; type Error = Error; })* } }
macro_rules! owner { ($(#[$about:meta])* $name:literal, $t:ident { $($field:ident : $ty:ty),* $(,)? }) => { #[method($name, public, only = "workspace_owner", interactive_only)] $(#[$about])* pub struct $t { $(pub $field: $ty),* } }; }

/// All websites in the selected spaces with their address, state and storage, the traffic of the last 30 days, and the limits
/// of the workspace. Begin here for the ids of sites.
#[method("publish.overview", public, tool = "read")]
pub struct OverviewCall {}
/// Runs the regular clean-up of Publish now.
#[method("publish.maintenance.run", public, only = "super_admin", interactive_only, spaces = "none")]
pub struct RunMaintenance {}
/// Creates an empty website with its address. It shows something only after files are deployed to it.
#[method("publish.sites.create", public)]
pub struct CreateSite {
    /// Made by the caller, 8 to 128 letters, digits, `-` or `_`. The same one again does nothing new, so trying again is safe.
    pub operation_id: String,
    pub name: String,
    /// The start of its address: small letters, digits and `-`. Made from the name if left out.
    pub slug: Option<String>,
    /// One of the selected spaces.
    pub space: SpaceId,
}
/// One website with its channels, domains, releases and newest uploads. Select its space.
#[method("publish.sites.get", public, spaces = "single", tool = "read")]
pub struct GetSite {
    pub site: Id<Site>,
}
/// Changes the name of a website. Its address stays.
#[method("publish.sites.rename", public, spaces = "single")]
pub struct RenameSite {
    pub site: Id<Site>,
    pub name: String,
    /// `route_revision` of the site. If somebody changed it since, nothing is done.
    pub expected_revision: i64,
}
owner!(
    /// Moves a website to another space. Both spaces have to be selected.
    "publish.sites.move", MoveSite { site: Id<Site>, source_space: SpaceId, target_space: SpaceId, expected_revision: i64 }
);
/// Switches a website on or off. Nothing is deleted.
#[method("publish.sites.set_enabled", public, only = "workspace_owner", interactive_only, spaces = "single")]
pub struct SetSiteEnabled {
    pub site: Id<Site>,
    pub enabled: bool,
    /// `route_revision` of the site. If somebody changed it since, nothing is done.
    pub expected_revision: i64,
}
/// Deletes a website with all releases, previews and domains. Cannot be undone.
#[method("publish.sites.delete", public, only = "workspace_owner", interactive_only, spaces = "single")]
pub struct DeleteSite {
    pub site: Id<Site>,
    /// The exact name of the site, to be sure.
    pub name: String,
    /// `route_revision` of the site. If somebody changed it since, nothing is done.
    pub expected_revision: i64,
}

/// For apps: starts an upload of files for a new release, and gives links for sending those that the server does not have.
#[method("publish.deploy.start", public, spaces = "single", tool = false)]
pub struct StartDeploy {
    pub site: Id<Site>,
    /// Made by the caller, 8 to 128 letters, digits, `-` or `_`. The same one again does nothing new, so trying again is safe.
    pub operation_id: String,
    /// folder, zip, api
    pub kind: String,
    /// At most 500. For more, leave it empty and send chunks.
    pub files: Vec<FileSpec>,
    /// Only with chunks.
    pub manifest_hash: Option<String>,
    pub chunk_count: Option<u32>,
    pub message: String,
    pub channel: Option<Id<Channel>>,
    /// Shows the release as soon as it is ready, on `channel` or else live.
    pub promote: bool,
}
/// For apps: sends one part of a long list of files, before `publish.deploy.close_manifest`.
#[method("publish.deploy.put_chunk", public, spaces = "single", tool = false)]
pub struct PutManifestChunk {
    pub site: Id<Site>,
    pub upload: Id<Upload>,
    /// From 0.
    pub index: u32,
    pub hash: String,
    pub files: Vec<FileSpec>,
}
/// For apps: checks that all parts of the list of files are there, and gives the links for sending the files.
#[method("publish.deploy.close_manifest", public, spaces = "single", tool = false)]
pub struct CloseManifest {
    pub site: Id<Site>,
    pub upload: Id<Upload>,
}
/// The uploads of a website with their state, also those that are not finished.
#[method("publish.deploy.list", public, spaces = "single", tool = "read")]
pub struct ListDeploys {
    pub site: Id<Site>,
}
/// One upload of a website: how far it is, and which files are missing.
#[method("publish.deploy.get", public, spaces = "single", tool = "read")]
pub struct GetDeploy {
    pub site: Id<Site>,
    pub upload: Id<Upload>,
}
/// For apps: checks a file that was sent to its link.
#[method("publish.upload.finish", public, spaces = "single", tool = false)]
pub struct FinishUpload {
    pub site: Id<Site>,
    pub upload: Id<Upload>,
    pub path: String,
    /// From the upload, with the link.
    pub attempt: String,
}
/// Gives up an upload that is not finished. What is published stays as it is.
#[method("publish.deploy.abort", public, spaces = "single")]
pub struct AbortDeploy {
    pub site: Id<Site>,
    pub upload: Id<Upload>,
}
/// For apps: makes a release from an upload when all files are there. It is prepared in the background; `publish.releases.get`
/// tells when it is ready.
#[method("publish.deploy.finalize", public, spaces = "single", tool = false)]
pub struct FinalizeDeploy {
    pub site: Id<Site>,
    pub upload: Id<Upload>,
    /// Made by the caller, 8 to 128 letters, digits, `-` or `_`. The same one again does nothing new, so trying again is safe.
    pub finalize_key: String,
}

/// The releases of a website, the newest first, with their state and the channels that show them.
#[method("publish.releases.list", public, spaces = "single", tool = "read")]
pub struct ListReleases {
    pub site: Id<Site>,
    /// The number of the last release of the page before.
    pub after: Option<String>,
    /// 1 to 200.
    pub count: u32,
}
/// One release of a website with its state, settings and first 500 files.
#[method("publish.releases.get", public, spaces = "single", tool = "read")]
pub struct GetRelease {
    pub site: Id<Site>,
    pub release: Id<Release>,
}
/// The files of a release, sorted by path.
#[method("publish.releases.files", public, spaces = "single", tool = "read")]
pub struct ReleaseFiles {
    pub site: Id<Site>,
    pub release: Id<Release>,
    /// The last path of the page before.
    pub after: Option<String>,
    /// 1 to 500.
    pub count: u32,
}
/// Deletes a release with its files. Cannot be undone. Not possible while a channel shows it or it is being prepared.
#[method("publish.releases.delete", public, spaces = "single")]
pub struct DeleteRelease {
    pub site: Id<Site>,
    pub release: Id<Release>,
    /// `created_at` of the release, to be sure it is the right one.
    pub expected_created_at: i64,
    /// `manifest_hash` of the release.
    pub expected_manifest_hash: String,
}
/// Prepares a release again that has failed. It works in the background; `publish.releases.get` tells when it is ready.
#[method("publish.releases.retry_prepare", public, spaces = "single")]
pub struct RetryRelease {
    pub site: Id<Site>,
    pub release: Id<Release>,
}

/// The channels of a website: live and its previews, with their address and the release they show.
#[method("publish.channels.list", public, spaces = "single", tool = "read")]
pub struct ListChannels {
    pub site: Id<Site>,
}
/// Creates a preview of a website with an address of its own. Choose what it shows with `publish.channels.promote`.
#[method("publish.channels.create", public, spaces = "single")]
pub struct CreateChannel {
    pub site: Id<Site>,
    /// Made by the caller, 8 to 128 letters, digits, `-` or `_`. The same one again does nothing new, so trying again is safe.
    pub operation_id: String,
    /// Up to 21 small letters, digits and `-`. Part of the address.
    pub name: String,
    /// In milliseconds since 1970, one hour to 30 days from now.
    pub expires_at: i64,
}
/// Changes when a preview ends. Not for the live channel.
#[method("publish.channels.update", public, spaces = "single")]
pub struct UpdateChannel {
    pub site: Id<Site>,
    pub channel: Id<Channel>,
    /// In milliseconds since 1970, one hour to 30 days from now.
    pub expires_at: i64,
    /// `revision` of the channel. If it changed since, nothing is done.
    pub expected_revision: i64,
}
/// Shows a release on a channel. On the live channel, everybody sees it at once. For going back, give an older release.
#[method("publish.channels.promote", public, spaces = "single")]
pub struct PromoteChannel {
    pub site: Id<Site>,
    /// From `publish.channels.list`.
    pub channel: Id<Channel>,
    /// One that is ready, from `publish.releases.list`.
    pub release: Id<Release>,
    /// `revision` of the channel. If it changed since, nothing is done.
    pub expected_revision: i64,
    /// Made by the caller, 8 to 128 letters, digits, `-` or `_`. The same one again does nothing new, so trying again is safe.
    pub operation_id: String,
    /// Notes that it goes back to an older release. It does the same.
    pub rollback: bool,
}
/// Deletes a preview. Its address stops working, the release stays. The live channel cannot be deleted.
#[method("publish.channels.delete", public, spaces = "single")]
pub struct DeleteChannel {
    pub site: Id<Site>,
    pub channel: Id<Channel>,
    /// `revision` of the channel. If it changed since, nothing is done.
    pub expected_revision: i64,
}

/// The settings of a website, such as redirects, rewrites and headers: the draft, and what is live.
#[method("publish.config.get", public, spaces = "single", tool = "read")]
pub struct GetConfig {
    pub site: Id<Site>,
}
#[data]
pub struct ConfigDetails {
    pub draft: Value,
    pub live: Option<Value>,
    pub config_revision: i64,
    pub live_release: Option<Id<Release>>,
}
/// Checks settings for a website without saving them. Give a release as well, as some settings need certain files.
#[method("publish.config.validate", public, spaces = "single", tool = "read")]
pub struct ValidateConfig {
    pub site: Id<Site>,
    /// All of it, as `publish.config.get` gives it.
    pub config: Value,
    pub release: Option<Id<Release>>,
}
#[data]
pub struct ConfigValidation {
    pub valid: bool,
    pub errors: Vec<String>,
    pub warnings: Vec<String>,
}
/// Saves settings of a website as a draft. They are used by the next release; for the live one use `publish.config.apply`.
#[method("publish.config.save_draft", public, spaces = "single")]
pub struct SaveConfig {
    pub site: Id<Site>,
    /// All of it. Replaces the draft.
    pub config: Value,
    /// `config_revision` of `publish.config.get`. If it changed since, nothing is saved.
    pub expected_revision: i64,
}
/// Uses new settings on the live website: makes a release with the same files, which goes live as soon as it is ready.
#[method("publish.config.apply", public, spaces = "single")]
pub struct ApplyConfig {
    pub site: Id<Site>,
    /// All of it. Also becomes the draft.
    pub config: Value,
    /// `config_revision` of `publish.config.get`.
    pub expected_config_revision: i64,
    /// The one that is live now.
    pub source_release: Id<Release>,
    /// `revision` of the live channel.
    pub expected_channel_revision: i64,
    /// Made by the caller, 8 to 128 letters, digits, `-` or `_`. The same one again does nothing new, so trying again is safe.
    pub operation_id: String,
}

/// The own domains of a website with their state, and the DNS records they need.
#[method("publish.domains.list", public, spaces = "single", tool = "read")]
pub struct ListDomains {
    pub site: Id<Site>,
}
owner!(
    /// Adds an own domain to a website. Then set the DNS records from the reply, and call `publish.domains.verify`.
    "publish.domains.add", AddDomain { site: Id<Site>, operation_id: String, hostname: String }
);
owner!(
    /// Checks the DNS records of a domain and gets its certificate.
    "publish.domains.verify", VerifyDomain { site: Id<Site>, domain: Id<Domain> }
);
owner!(
    /// Makes a domain that failed ready to be verified again. It may need a new DNS record, see the reply.
    "publish.domains.retry", RetryDomain { site: Id<Site>, domain: Id<Domain>, operation_id: String }
);
owner!(
    /// Makes a domain show the website itself, or send visitors on to another domain of the same website.
    "publish.domains.set_primary", SetDomainRouting { site: Id<Site>, domain: Id<Domain>, redirect_to: Option<Id<Domain>> }
);
owner!(
    /// Removes a domain from a website. The address stops working.
    "publish.domains.remove", RemoveDomain { site: Id<Site>, domain: Id<Domain> }
);
/// Tries again to delete a website whose deletion got stuck. Does nothing for other websites.
#[method("publish.sites.retry_cleanup", public, spaces = "single")]
pub struct RetryCleanup {
    pub site: Id<Site>,
}

/// Storage, requests and traffic of one website, or of all in the selected spaces.
#[method("publish.usage.get", public, spaces = "single", tool = "read")]
pub struct GetUsage {
    /// Without one, all of them.
    pub site: Option<Id<Site>>,
    /// 1 to 90.
    pub days: u32,
}
/// The domain under which websites get their addresses, and the limits of the workspace.
#[method("publish.settings.get", public, tool = "read")]
pub struct GetSettings {}
/// Changes the limits for websites. The domain cannot be changed here.
#[method("publish.settings.update", public, only = "super_admin", interactive_only, spaces = "none")]
pub struct UpdateSettings {
    pub base_domain: Option<String>,
    pub limits: Limits,
}
/// Blocks a website, or allows it again. While it is blocked, its owner cannot switch it on.
#[method("publish.sites.suspend", public, only = "super_admin", interactive_only, spaces = "none")]
pub struct SuspendSite {
    pub site: Id<Site>,
    pub suspended: bool,
}

gives!(OverviewCall => Overview, CreateSite => SiteDetails, GetSite => SiteDetails, RenameSite => SiteInfo, MoveSite => SiteInfo,
 SetSiteEnabled => SiteInfo, DeleteSite => (), StartDeploy => UploadInfo, PutManifestChunk => (), CloseManifest => UploadInfo,
 ListDeploys => Vec<UploadInfo>, GetDeploy => UploadInfo, FinishUpload => UploadInfo, AbortDeploy => (), FinalizeDeploy => ReleaseInfo,
 ListReleases => Vec<ReleaseInfo>, GetRelease => ReleaseDetails, ReleaseFiles => Vec<ReleaseFileInfo>, DeleteRelease => (), RetryRelease => ReleaseInfo,
 ListChannels => Vec<ChannelInfo>, CreateChannel => ChannelInfo, UpdateChannel => ChannelInfo, PromoteChannel => ChannelInfo, DeleteChannel => (),
 GetConfig => ConfigDetails, ValidateConfig => ConfigValidation, SaveConfig => ConfigDetails, ApplyConfig => ReleaseInfo,
 ListDomains => Vec<DomainInfo>, AddDomain => DomainInfo, VerifyDomain => DomainInfo, RetryDomain => DomainInfo, SetDomainRouting => DomainInfo, RemoveDomain => (), RetryCleanup => SiteDetails, GetUsage => Usage,
 GetSettings => PublishSettings, UpdateSettings => PublishSettings, SuspendSite => SiteInfo, RunMaintenance => ());

#[job("publish.release.prepare")]
pub struct PrepareRelease {
    pub release: Id<Release>,
}
#[job("publish.cleanup")]
pub struct CleanUp {}
#[event("publish.release.ready")]
pub struct ReleaseReady {
    pub site: Id<Site>,
    pub release: Id<Release>,
}
#[event("publish.release.promoted")]
pub struct ReleasePromoted {
    pub site: Id<Site>,
    pub channel: Id<Channel>,
    pub release: Id<Release>,
    pub route_revision: i64,
}
#[event("publish.domain.changed")]
pub struct DomainChanged {
    pub site: Id<Site>,
    pub domain: Id<Domain>,
    pub status: String,
}
