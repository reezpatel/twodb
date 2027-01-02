//! Schema history shared by the Fincal server and encrypted native apps.

/// Suggestions were private to `owner_id` before household members could share all Fincal data.
pub const SUGGESTION_TABLE: &str = "fincal__suggestion";
pub const OWNER_SUGGESTIONS: &str = "id user:owner_id";
