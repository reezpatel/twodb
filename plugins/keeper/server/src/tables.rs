//! Server-private state; none of these rows is exposed through table sync.
use keeper_api::*;
use twodb_sdk::prelude::*;

#[table(visible = "server")]
pub struct CanonicalLinkRow {
    pub id: Id<CanonicalLinkRow>,
    pub normalization_version: u32,
    #[index]
    pub normalized_url: String,
    pub original_url: String,
    pub final_url: String,
    pub title: String,
    pub description: String,
    pub site_name: String,
    /// pending, fetching, ready, failed, unsupported.
    pub state: String,
    pub attempts: u32,
    pub fetched_at: Option<i64>,
    #[index]
    pub next_attempt_at: Option<i64>,
    pub last_error: String,
    pub http_status: Option<u32>,
    pub health_state: String,
    pub health_at: Option<i64>,
    pub last_referenced_at: i64,
}

#[table(visible = "server", index = "link_id, kind")]
pub struct LinkAssetRow {
    pub id: Id<LinkAssetRow>,
    pub link_id: Id<CanonicalLinkRow>,
    /// favicon, og_image.
    pub kind: String,
    pub file: Option<FileId>,
    pub source_url: String,
    pub content_hash: String,
    /// False while a replacement file is being uploaded; projections require true.
    pub stored: bool,
    pub fetched_at: i64,
}

#[table(visible = "server")]
pub struct BrowserStateRow {
    #[id]
    pub profile_id: Id<BrowserProfileRow>,
    pub owner_id: UserId,
    pub revision: i64,
    pub generation: String,
    pub acknowledged_revision: i64,
    pub last_full_reconcile: Option<i64>,
}

#[table(visible = "server", index = "profile_id, revision")]
pub struct BrowserChangeRow {
    #[id]
    pub profile_id: Id<BrowserProfileRow>,
    #[id]
    pub revision_key: String,
    #[index]
    pub revision: i64,
    pub operation_id: String,
    pub operation: String,
    pub payload: Json<BrowserRemoteChange>,
    pub created_at: i64,
}

#[table(visible = "server")]
pub struct BrowserReconcileRow {
    #[id]
    pub profile_id: Id<BrowserProfileRow>,
    pub owner_id: UserId,
    pub generation: String,
    pub started_at: i64,
    pub complete_upload: bool,
    pub exported: bool,
    pub chunks: Json<std::collections::BTreeMap<String, Vec<BrowserSnapshotChunk>>>,
}

#[table(visible = "server", index = "profile_id, created_at")]
pub struct BrowserBatchRow {
    pub id: Id<BrowserBatchRow>,
    pub profile_id: Id<BrowserProfileRow>,
    pub owner_id: UserId,
    pub batch_id: String,
    pub request_hash: String,
    pub reply: Json<BrowserSyncReply>,
    pub created_at: i64,
}

#[table(visible = "server", index = "owner_id, created_at")]
pub struct ImportStateRow {
    pub id: Id<ImportRow>,
    pub owner_id: UserId,
    /// import, export.
    pub operation: String,
    pub format: String,
    pub name: String,
    pub state: String,
    pub total: u32,
    pub completed: u32,
    pub failed: u32,
    pub summary: Json<ImportSummary>,
    pub folder_id: Option<Id<BookmarkFolderRow>>,
    pub duplicates: String,
    pub input: String,
    pub include_archived: bool,
    pub output: Option<FileId>,
    pub content_hash: String,
    pub created_at: i64,
}
