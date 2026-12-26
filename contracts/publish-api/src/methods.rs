use crate::*;
use serde_json::Value;
use twodb_contract::prelude::*;

macro_rules! gives { ($($t:ty => $o:ty),* $(,)?) => { $(impl Returns for $t { type Output = $o; type Error = Error; })* } }
macro_rules! public { ($name:literal, $t:ident { $($field:ident : $ty:ty),* $(,)? }) => { #[method($name, public)] pub struct $t { $(pub $field: $ty),* } }; }
macro_rules! owner { ($name:literal, $t:ident { $($field:ident : $ty:ty),* $(,)? }) => { #[method($name, public, only = "workspace_owner", interactive_only)] pub struct $t { $(pub $field: $ty),* } }; }

public!("publish.overview", OverviewCall {});
#[method("publish.maintenance.run", public, only = "super_admin", interactive_only, spaces = "none")]
pub struct RunMaintenance {}
public!("publish.sites.create", CreateSite { operation_id: String, name: String, slug: Option<String>, space: SpaceId });
#[method("publish.sites.get", public, spaces = "single")]
pub struct GetSite {
    pub site: Id<Site>,
}
#[method("publish.sites.rename", public, spaces = "single")]
pub struct RenameSite {
    pub site: Id<Site>,
    pub name: String,
    pub expected_revision: i64,
}
owner!("publish.sites.move", MoveSite { site: Id<Site>, source_space: SpaceId, target_space: SpaceId, expected_revision: i64 });
#[method("publish.sites.set_enabled", public, only = "workspace_owner", interactive_only, spaces = "single")]
pub struct SetSiteEnabled {
    pub site: Id<Site>,
    pub enabled: bool,
    pub expected_revision: i64,
}
#[method("publish.sites.delete", public, only = "workspace_owner", interactive_only, spaces = "single")]
pub struct DeleteSite {
    pub site: Id<Site>,
    pub name: String,
    pub expected_revision: i64,
}

#[method("publish.deploy.start", public, spaces = "single")]
pub struct StartDeploy {
    pub site: Id<Site>,
    pub operation_id: String,
    pub kind: String,
    pub files: Vec<FileSpec>,
    pub manifest_hash: Option<String>,
    pub chunk_count: Option<u32>,
    pub message: String,
    pub channel: Option<Id<Channel>>,
    pub promote: bool,
}
#[method("publish.deploy.put_chunk", public, spaces = "single")]
pub struct PutManifestChunk {
    pub site: Id<Site>,
    pub upload: Id<Upload>,
    pub index: u32,
    pub hash: String,
    pub files: Vec<FileSpec>,
}
#[method("publish.deploy.close_manifest", public, spaces = "single")]
pub struct CloseManifest {
    pub site: Id<Site>,
    pub upload: Id<Upload>,
}
#[method("publish.deploy.list", public, spaces = "single")]
pub struct ListDeploys {
    pub site: Id<Site>,
}
#[method("publish.deploy.get", public, spaces = "single")]
pub struct GetDeploy {
    pub site: Id<Site>,
    pub upload: Id<Upload>,
}
#[method("publish.upload.finish", public, spaces = "single")]
pub struct FinishUpload {
    pub site: Id<Site>,
    pub upload: Id<Upload>,
    pub path: String,
    pub attempt: String,
}
#[method("publish.deploy.abort", public, spaces = "single")]
pub struct AbortDeploy {
    pub site: Id<Site>,
    pub upload: Id<Upload>,
}
#[method("publish.deploy.finalize", public, spaces = "single")]
pub struct FinalizeDeploy {
    pub site: Id<Site>,
    pub upload: Id<Upload>,
    pub finalize_key: String,
}

#[method("publish.releases.list", public, spaces = "single")]
pub struct ListReleases {
    pub site: Id<Site>,
    pub after: Option<String>,
    pub count: u32,
}
#[method("publish.releases.get", public, spaces = "single")]
pub struct GetRelease {
    pub site: Id<Site>,
    pub release: Id<Release>,
}
#[method("publish.releases.files", public, spaces = "single")]
pub struct ReleaseFiles {
    pub site: Id<Site>,
    pub release: Id<Release>,
    pub after: Option<String>,
    pub count: u32,
}
#[method("publish.releases.delete", public, spaces = "single")]
pub struct DeleteRelease {
    pub site: Id<Site>,
    pub release: Id<Release>,
    pub expected_created_at: i64,
    pub expected_manifest_hash: String,
}
#[method("publish.releases.retry_prepare", public, spaces = "single")]
pub struct RetryRelease {
    pub site: Id<Site>,
    pub release: Id<Release>,
}

#[method("publish.channels.list", public, spaces = "single")]
pub struct ListChannels {
    pub site: Id<Site>,
}
#[method("publish.channels.create", public, spaces = "single")]
pub struct CreateChannel {
    pub site: Id<Site>,
    pub operation_id: String,
    pub name: String,
    pub expires_at: i64,
}
#[method("publish.channels.update", public, spaces = "single")]
pub struct UpdateChannel {
    pub site: Id<Site>,
    pub channel: Id<Channel>,
    pub expires_at: i64,
    pub expected_revision: i64,
}
#[method("publish.channels.promote", public, spaces = "single")]
pub struct PromoteChannel {
    pub site: Id<Site>,
    pub channel: Id<Channel>,
    pub release: Id<Release>,
    pub expected_revision: i64,
    pub operation_id: String,
    pub rollback: bool,
}
#[method("publish.channels.delete", public, spaces = "single")]
pub struct DeleteChannel {
    pub site: Id<Site>,
    pub channel: Id<Channel>,
    pub expected_revision: i64,
}

#[method("publish.config.get", public, spaces = "single")]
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
#[method("publish.config.validate", public, spaces = "single")]
pub struct ValidateConfig {
    pub site: Id<Site>,
    pub config: Value,
    pub release: Option<Id<Release>>,
}
#[data]
pub struct ConfigValidation {
    pub valid: bool,
    pub errors: Vec<String>,
    pub warnings: Vec<String>,
}
#[method("publish.config.save_draft", public, spaces = "single")]
pub struct SaveConfig {
    pub site: Id<Site>,
    pub config: Value,
    pub expected_revision: i64,
}
#[method("publish.config.apply", public, spaces = "single")]
pub struct ApplyConfig {
    pub site: Id<Site>,
    pub config: Value,
    pub expected_config_revision: i64,
    pub source_release: Id<Release>,
    pub expected_channel_revision: i64,
    pub operation_id: String,
}

#[method("publish.domains.list", public, spaces = "single")]
pub struct ListDomains {
    pub site: Id<Site>,
}
owner!("publish.domains.add", AddDomain { site: Id<Site>, operation_id: String, hostname: String });
owner!("publish.domains.verify", VerifyDomain { site: Id<Site>, domain: Id<Domain> });
owner!("publish.domains.retry", RetryDomain { site: Id<Site>, domain: Id<Domain>, operation_id: String });
owner!("publish.domains.set_primary", SetDomainRouting { site: Id<Site>, domain: Id<Domain>, redirect_to: Option<Id<Domain>> });
owner!("publish.domains.remove", RemoveDomain { site: Id<Site>, domain: Id<Domain> });
#[method("publish.sites.retry_cleanup", public, spaces = "single")]
pub struct RetryCleanup {
    pub site: Id<Site>,
}

#[method("publish.usage.get", public, spaces = "single")]
pub struct GetUsage {
    pub site: Option<Id<Site>>,
    pub days: u32,
}
public!("publish.settings.get", GetSettings {});
#[method("publish.settings.update", public, only = "super_admin", interactive_only, spaces = "none")]
pub struct UpdateSettings {
    pub base_domain: Option<String>,
    pub limits: Limits,
}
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
