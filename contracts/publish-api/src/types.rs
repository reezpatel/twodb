use serde_json::Value;
use twodb_contract::prelude::*;

#[derive(Debug)]
pub struct Site;
#[derive(Debug)]
pub struct Release;
#[derive(Debug)]
pub struct Channel;
#[derive(Debug)]
pub struct Upload;
#[derive(Debug)]
pub struct Domain;

#[data]
pub struct SiteInfo {
    pub id: Id<Site>,
    pub name: String,
    pub slug: String,
    pub space: SpaceId,
    pub default_url: String,
    pub status: String,
    pub suspended: bool,
    pub draft_config: Value,
    pub live_release: Option<Id<Release>>,
    pub live_number: Option<i64>,
    pub release_count: u64,
    pub storage_bytes: u64,
    pub next_release_number: i64,
    pub deleting_error: Option<String>,
    pub route_revision: i64,
    pub config_revision: i64,
    pub created_by: UserId,
    pub created_at: i64,
    pub updated_at: i64,
}
#[data]
pub struct Overview {
    pub sites: Vec<SiteInfo>,
    pub base_domain: Option<String>,
    pub can_manage_domains: bool,
    pub limits: Limits,
    pub storage_bytes: u64,
    pub requests_30d: u64,
    pub response_bytes_30d: u64,
}
#[data]
pub struct Limits {
    pub sites: u32,
    pub files_per_release: u32,
    pub file_bytes: u64,
    pub release_bytes: u64,
    pub channels: u32,
    pub active_uploads: u32,
    pub workspace_bytes: u64,
}
impl Default for Limits {
    fn default() -> Self {
        Self {
            sites: 100,
            files_per_release: 20_000,
            file_bytes: 512 << 20,
            release_bytes: 5 << 30,
            channels: 50,
            active_uploads: 5,
            workspace_bytes: 100 << 30,
        }
    }
}
#[data]
pub struct SiteDetails {
    pub site: SiteInfo,
    pub channels: Vec<ChannelInfo>,
    pub domains: Vec<DomainInfo>,
    pub recent_releases: Vec<ReleaseInfo>,
    pub uploads: Vec<UploadInfo>,
}
#[data]
pub struct FileSpec {
    pub path: String,
    pub sha256: String,
    pub size: u64,
    pub content_type: Option<String>,
}
#[data]
pub struct UploadInstruction {
    pub path: String,
    pub sha256: String,
    pub size: u64,
    pub link: crate::UploadLink,
    pub attempt: String,
}
#[data]
pub struct UploadInfo {
    pub id: Id<Upload>,
    pub site: Id<Site>,
    pub kind: String,
    pub state: String,
    pub operation_id: String,
    pub manifest_complete: bool,
    pub manifest_hash: String,
    pub file_count: u64,
    pub original_bytes: u64,
    pub uploaded_files: u64,
    pub uploaded_bytes: u64,
    pub missing: Vec<UploadInstruction>,
    pub files: Vec<UploadFileInfo>,
    pub release: Option<Id<Release>>,
    pub error: Option<String>,
    pub message: String,
    pub channel: Option<Id<Channel>>,
    pub promote: bool,
    pub created_at: i64,
    pub updated_at: i64,
    pub expires_at: i64,
}
#[data]
pub struct UploadFileInfo {
    pub path: String,
    pub sha256: String,
    pub size: u64,
    pub content_type: String,
    pub state: String,
    pub attempt: String,
}
#[data]
pub struct ReleaseInfo {
    pub id: Id<Release>,
    pub site: Id<Site>,
    pub number: i64,
    pub status: String,
    pub source: String,
    pub source_release: Option<Id<Release>>,
    pub message: String,
    pub config: Value,
    pub config_hash: String,
    pub manifest_hash: String,
    pub file_count: u64,
    pub original_bytes: u64,
    pub gzip_bytes: u64,
    pub brotli_bytes: u64,
    pub failed_at: Option<i64>,
    pub prepare_attempts: u32,
    pub created_by: UserId,
    pub created_at: i64,
    pub ready_at: Option<i64>,
    pub error: Option<String>,
    pub channels: Vec<String>,
    pub protected: bool,
    pub promotion_applied: bool,
    pub promotion_error: Option<String>,
    pub prepared_files: u64,
    pub created_by_name: String,
    pub api_key_name: Option<String>,
}
#[data]
pub struct ReleaseFileInfo {
    pub path: String,
    pub sha256: String,
    pub size: u64,
    pub content_type: String,
    pub gzip_size: Option<u64>,
    pub brotli_size: Option<u64>,
}
#[data]
pub struct ReleaseDetails {
    pub release: ReleaseInfo,
    pub files: Vec<ReleaseFileInfo>,
}
#[data]
pub struct ChannelInfo {
    pub id: Id<Channel>,
    pub site: Id<Site>,
    pub name: String,
    pub kind: String,
    pub url: String,
    pub hostname: String,
    pub release: Option<Id<Release>>,
    pub release_number: Option<i64>,
    pub revision: i64,
    pub expires_at: Option<i64>,
    pub grace_until: Option<i64>,
    pub created_by: UserId,
    pub created_at: i64,
    pub updated_at: i64,
}
#[data]
pub struct DomainInfo {
    pub id: Id<Domain>,
    pub site: Id<Site>,
    pub hostname: String,
    pub status: String,
    pub certificate_state: String,
    pub certificate_expires_at: Option<i64>,
    pub created_by: UserId,
    pub txt_name: String,
    pub txt_value: String,
    pub cname_target: String,
    pub ownership_verified: bool,
    pub route_verified: bool,
    pub redirect_to: Option<Id<Domain>>,
    pub pending_expires_at: Option<i64>,
    pub last_checked_at: Option<i64>,
    pub next_attempt_at: Option<i64>,
    pub attempts: u32,
    pub last_error: Option<String>,
    pub created_at: i64,
}
#[data]
pub struct ChannelUsage {
    pub name: String,
    pub requests: u64,
    pub response_bytes: u64,
}
#[data]
pub struct UsagePoint {
    pub bucket: i64,
    pub requests: u64,
    pub response_bytes: u64,
    pub status_2xx: u64,
    pub status_3xx: u64,
    pub status_4xx: u64,
    pub status_5xx: u64,
    pub cache_hits: u64,
}
#[data]
pub struct Usage {
    pub site: Option<Id<Site>>,
    pub storage_bytes: u64,
    pub unique_object_bytes: u64,
    pub original_bytes: u64,
    pub gzip_bytes: u64,
    pub brotli_bytes: u64,
    pub reserved_bytes: u64,
    pub release_count: u64,
    pub month_response_bytes: u64,
    pub month_request_count: u64,
    pub request_count: u64,
    pub response_bytes: u64,
    pub deploy_upload_bytes: u64,
    pub points: Vec<UsagePoint>,
    pub approximate: bool,
    pub channels: Vec<ChannelUsage>,
}
#[data]
pub struct PublishSettings {
    pub base_domain: Option<String>,
    pub limits: Limits,
}
