//! All members share the connections, so all of this is for the whole workspace. Keys and tokens are in the
//! encrypted store instead.
use std::collections::BTreeMap;
use twodb_contract::{ApiKeyId, prelude::*};
use tworouter_api::{Connection, Contract, ConnectionId, ConnectionState, ModelInfo, QuotaInfo};


#[table(visible = "workspace")]
pub struct ConnectionRow {
    pub id: ConnectionId,
    pub name: String,
    pub provider: String,
    pub base_url: String,
    pub fields: Json<BTreeMap<String, String>>,
    pub secrets: Json<Vec<String>>,
    pub default_model: Option<String>,
    /// The provider has accepted its key.
    pub checked: bool,
    pub needs_sign_in: bool,
    pub problem: Option<String>,
    pub models: u32,
    pub added_by: UserId,
    pub created: i64,
    pub quota_checked: Option<i64>,
    pub quota_problem: Option<String>,
}
impl ConnectionRow {
    pub fn info(self) -> Connection {
        Connection {
            state: match &self.problem {
                _ if self.needs_sign_in => ConnectionState::NeedsSignIn,
                Some(_) => ConnectionState::Failed,
                None if self.checked => ConnectionState::Works,
                None => ConnectionState::Unknown,
            },
            id: self.id,
            name: self.name,
            provider: self.provider,
            base_url: self.base_url,
            fields: self.fields.0,
            secrets: self.secrets.0,
            default_model: self.default_model,
            problem: self.problem,
            models: self.models,
            added_by: self.added_by,
            created: self.created,
        }
    }
}

#[table(visible = "parent(ConnectionRow, connection)")]
pub struct ModelRow {
    #[id]
    pub connection: ConnectionId,
    #[id]
    pub model: String,
    pub info: Json<ModelInfo>,
}
#[table(visible = "parent(ConnectionRow, connection)")]
pub struct QuotaRow {
    #[id]
    pub connection: ConnectionId,
    #[id]
    pub name: String,
    pub place: u32,
    pub info: Json<Option<QuotaInfo>>,
}

/// One request. Kept for 90 days.
#[table(visible = "workspace")]
pub struct RequestRow {
    pub id: Id<RequestRow>,
    #[index]
    pub at: i64,
    #[index]
    pub connection: ConnectionId,
    pub connection_name: String,
    pub model: String,
    pub user: Option<UserId>,
    pub api_key: Option<ApiKeyId>,
    pub plugin: Option<String>,
    /// `ok`, `failed` or `cancelled`.
    pub result: String,
    pub problem: Option<String>,
    pub input: Option<i64>,
    pub cached: Option<i64>,
    pub output: Option<i64>,
    pub ms: i64,
}

/// All requests of a day that have the first few columns in common.
#[table(visible = "workspace")]
pub struct UsageDayRow {
    pub id: Id<UsageDayRow>,
    #[index]
    pub day: String,
    pub connection: ConnectionId,
    pub model: String,
    pub user: Option<UserId>,
    pub api_key: Option<ApiKeyId>,
    pub plugin: Option<String>,
    pub connection_name: String,
    pub requests: i64,
    pub failed: i64,
    pub input: i64,
    pub cached: i64,
    pub output: i64,
    /// In millionths of a dollar.
    pub cost: i64,
    pub worth: i64,
    pub unpriced: i64,
    pub ms: i64,
    /// How many took how long. The key is `4 * log2(ms)`.
    pub times: Json<BTreeMap<u32, u32>>,
}
#[table(visible = "workspace")]
pub struct ToolDayRow {
    pub id: Id<ToolDayRow>,
    #[index]
    pub day: String,
    pub connection: ConnectionId,
    pub tool: String,
    pub asked: i64,
    pub ran: i64,
    pub failed: i64,
    pub ms: i64,
}
