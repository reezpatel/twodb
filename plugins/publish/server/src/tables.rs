use crate::util;
use publish_api::*;
use twodb_sdk::prelude::*;

#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize, schemars::JsonSchema)]
pub struct Promotion {
    pub channel: Id<Channel>,
    pub expected_revision: i64,
    pub operation_id: String,
    pub applied_at: Option<i64>,
    pub error: Option<String>,
}

#[table(spaces, visible = "server")]
pub struct SiteRow {
    pub id: Id<Site>,
    #[index]
    pub slug: String,
    pub name: String,
    pub hostname: String,
    pub status: String,
    pub suspended: bool,
    pub draft_config: Json<serde_json::Value>,
    pub route_revision: i64,
    pub config_revision: i64,
    pub next_release_number: i64,
    pub create_operation: String,
    pub create_request_hash: String,
    pub created_by: UserId,
    pub created_at: i64,
    pub updated_at: i64,
    pub deleting_error: Option<String>,
}
#[table(visible = "server", index = "site_id, number")]
pub struct ReleaseRow {
    pub id: Id<Release>,
    pub site_id: Id<Site>,
    pub number: i64,
    #[index]
    pub status: String,
    pub source: String,
    pub source_release_id: Option<Id<Release>>,
    pub message: String,
    pub config: Json<serde_json::Value>,
    pub manifest_hash: String,
    pub file_count: i64,
    pub original_bytes: i64,
    pub gzip_bytes: i64,
    pub brotli_bytes: i64,
    pub created_by: UserId,
    pub created_at: i64,
    pub ready_at: Option<i64>,
    pub failed_at: Option<i64>,
    pub last_error: Option<String>,
    pub operation_key: String,
    pub api_key_name: Option<String>,
    pub promotion: Json<Option<Promotion>>,
    pub prepare_generation: i64,
    pub prepared_files: i64,
}
#[table(visible = "server")]
pub struct ReleaseFileRow {
    #[id]
    pub release_id: Id<Release>,
    #[id]
    pub path: String,
    pub original_sha256: String,
    pub original_size: i64,
    pub media_type: String,
    #[index]
    pub identity_blob_id: Id<BlobRow>,
    #[index]
    pub gzip_blob_id: Option<Id<BlobRow>>,
    #[index]
    pub brotli_blob_id: Option<Id<BlobRow>>,
    pub compression_done: bool,
}
#[table(visible = "server", index = "site_id, name", index = "site_id, operation_id")]
pub struct ChannelRow {
    pub id: Id<Channel>,
    pub site_id: Id<Site>,
    pub name: String,
    pub kind: String,
    #[index]
    pub hostname: String,
    #[index]
    pub release_id: Option<Id<Release>>,
    pub revision: i64,
    #[index]
    pub expires_at: Option<i64>,
    pub preview_grace_until: Option<i64>,
    pub operation_id: String,
    pub request_hash: String,
    pub created_by: UserId,
    pub created_at: i64,
    pub updated_at: i64,
}
#[table(visible = "server", index = "site_id, state", index = "site_id, created_by, operation_id")]
pub struct UploadSessionRow {
    pub id: Id<Upload>,
    pub site_id: Id<Site>,
    pub kind: String,
    pub state: String,
    pub operation_id: String,
    pub request_hash: String,
    pub manifest_hash: String,
    pub chunk_count: u32,
    pub manifest_complete: bool,
    pub file_count: i64,
    pub original_bytes: i64,
    pub uploaded_files: i64,
    pub uploaded_bytes: i64,
    pub message: String,
    pub channel: Option<Id<Channel>>,
    pub promote: bool,
    pub created_by: UserId,
    pub created_at: i64,
    pub updated_at: i64,
    pub expires_at: i64,
    pub finalize_key: Option<String>,
    pub release_id: Option<Id<Release>>,
    pub last_error: Option<String>,
}
#[table(visible = "server", index = "session_id, state")]
pub struct UploadFileRow {
    #[id]
    pub session_id: Id<Upload>,
    #[id]
    pub path: String,
    pub original_sha256: String,
    pub original_size: i64,
    pub media_type: String,
    pub state: String,
    #[index]
    pub blob_id: Option<Id<BlobRow>>,
    pub attempt: String,
}
#[table(visible = "server", index = "session_id, chunk_index")]
pub struct UploadChunkRow {
    #[id]
    pub session_id: Id<Upload>,
    #[id]
    pub chunk_index: String,
    pub hash: String,
    pub files: Json<Vec<FileSpec>>,
}
#[table(visible = "server", index = "state, delete_after")]
pub struct BlobRow {
    pub id: Id<BlobRow>,
    #[index]
    pub sha256: String,
    pub variant: String,
    pub size: i64,
    pub state: String,
    pub kind: String,
    pub codec: String,
    pub derived_from: Option<Id<BlobRow>>,
    pub recipe: Option<String>,
    pub created_at: i64,
    pub verified_at: Option<i64>,
    pub delete_after: Option<i64>,
    pub last_error: Option<String>,
}
#[table(visible = "server")]
pub struct DomainRow {
    pub id: Id<Domain>,
    #[index]
    pub site_id: Id<Site>,
    #[index]
    pub hostname: String,
    pub status: String,
    pub certificate_state: String,
    pub certificate_expires_at: Option<i64>,
    pub ownership_verified: bool,
    pub route_verified: bool,
    pub redirect_to: Option<Id<Domain>>,
    pub last_checked_at: Option<i64>,
    pub next_attempt_at: Option<i64>,
    pub attempts: u32,
    pub txt_name: String,
    pub txt_value: String,
    pub last_error: Option<String>,
    pub created_at: i64,
    pub pending_expires_at: Option<i64>,
}
#[table(visible = "server", index = "site_id, created_at")]
pub struct AuditRow {
    #[id]
    pub site_id: Id<Site>,
    #[id]
    pub operation_id: String,
    pub request_hash: String,
    pub result: Json<serde_json::Value>,
    pub created_at: i64,
}
#[table(visible = "server", index = "site_id, hour, route_kind")]
pub struct AccessLogAggRow {
    #[id]
    pub site_id: Id<Site>,
    #[id]
    #[index]
    pub hour: String,
    #[id]
    pub route_kind: String,
    pub requests: i64,
    pub status_2xx: i64,
    pub status_3xx: i64,
    pub status_4xx: i64,
    pub status_5xx: i64,
    pub response_bytes: i64,
    pub cache_hits: i64,
}
#[table(visible = "server", index = "kind, period")]
pub struct UsageRow {
    pub id: Id<UsageRow>,
    pub kind: String,
    pub scope_id: String,
    pub period: String,
    pub counters: Json<serde_json::Value>,
    pub updated_at: i64,
}

/// Stable and portable between the Rust server and browser API. A small manifest is sha256(JSON(files));
/// chunks use the same array encoding and a chunked manifest is sha256(concat(decoded chunk hashes)).
pub fn manifest_hash(files: &[FileSpec]) -> Result<String> {
    let canonical = files
        .iter()
        .map(|f| serde_json::json!({"path":f.path,"sha256":f.sha256,"size":f.size,"content_type":f.content_type}))
        .collect::<Vec<_>>();
    util::hash(&canonical)
}
