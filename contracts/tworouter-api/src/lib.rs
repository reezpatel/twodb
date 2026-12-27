#![doc = include_str!("../README.md")]
use serde_json::Value;
use std::collections::BTreeMap;
use twodb_contract::{ApiKeyId, prelude::*};

contract!(
    "tworouter",
    methods = [
        ListProviders, ListConnections, CreateConnection, UpdateConnection, DeleteConnection, TestConnection, StartSignIn, FinishSignIn, ListModels, RefreshModels, AllModels,
        ListQuotas, RefreshQuotas, ReportUsage, LatestRequests, ReportTools, LogTool, Complete, Chat, Transcribe
    ],
    events = [RequestDone, SignInNeeded],
);

#[derive(Debug)]
pub enum ConnectionKind {}
pub type ConnectionId = Id<ConnectionKind>;
#[derive(Debug)]
pub enum SignInKind {}
pub type SignInId = Id<SignInKind>;

/// All providers of AI models that can be added, and what each needs.
#[method("tworouter.providers.list", public, tool = "read")]
pub struct ListProviders;
impl Returns for ListProviders {
    type Output = Vec<ProviderInfo>;
    type Error = Error;
}
#[data]
pub struct ProviderInfo {
    pub id: String,
    pub label: String,
    /// If there is none, the user has to enter it.
    pub base_url: Option<String>,
    pub fields: Vec<FieldInfo>,
    /// With a subscription, instead of `fields`.
    pub signs_in: bool,
    pub shows_quota: bool,
    pub transcribes: bool,
}
#[data]
pub struct FieldInfo {
    pub key: String,
    pub label: String,
    pub hint: String,
    pub secret: bool,
    pub required: bool,
}

/// All connected accounts of AI providers in the workspace, the oldest first, and whether they work. Secrets are never shown.
#[method("tworouter.connections.list", public, tool = "read")]
pub struct ListConnections;
impl Returns for ListConnections {
    type Output = Vec<Connection>;
    type Error = Error;
}
#[data]
pub struct Connection {
    pub id: ConnectionId,
    /// Stands before the model: `<name>/<model>`.
    pub name: String,
    pub provider: String,
    pub base_url: String,
    /// Without the secret ones.
    pub fields: BTreeMap<String, String>,
    /// The secret ones that are set.
    pub secrets: Vec<String>,
    /// Used if a request names only the connection.
    pub default_model: Option<String>,
    pub state: ConnectionState,
    /// Why it does not work.
    pub problem: Option<String>,
    pub models: u32,
    pub added_by: UserId,
    /// In milliseconds since 1970.
    pub created: i64,
}
#[data]
#[derive(Copy, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ConnectionState {
    Works,
    /// Not used yet, and the provider did not check the key.
    Unknown,
    NeedsSignIn,
    /// Did not work the last time.
    Failed,
}

/// Adds an account with a key. For those with a subscription, start with `tworouter.sign_in.start`.
#[method("tworouter.connections.create", public, interactive_only)]
pub struct CreateConnection {
    /// Letters, digits, dots, `-` and `_`.
    pub name: String,
    pub provider: String,
    #[serde(default)]
    pub base_url: Option<String>,
    /// By the key of the field.
    #[serde(default)]
    pub fields: BTreeMap<String, String>,
    #[serde(default)]
    pub default_model: Option<String>,
}
impl Returns for CreateConnection {
    type Output = Saved;
    type Error = Error;
}
#[data]
pub struct Saved {
    pub connection: Connection,
    /// It is saved, but something did not work.
    pub warning: Option<String>,
}

/// Changes what is given. A new address needs the secrets again, so that a saved key is never sent somewhere else.
#[method("tworouter.connections.update", public, interactive_only)]
pub struct UpdateConnection {
    pub id: ConnectionId,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub base_url: Option<String>,
    /// Empty secrets are kept as they are.
    #[serde(default)]
    pub fields: BTreeMap<String, String>,
    /// Empty for none.
    #[serde(default)]
    pub default_model: Option<String>,
}
impl Returns for UpdateConnection {
    type Output = Saved;
    type Error = Error;
}

/// Removes an account with its keys. Its usage stays in the reports.
#[method("tworouter.connections.delete", public, interactive_only)]
pub struct DeleteConnection {
    pub id: ConnectionId,
}
impl Returns for DeleteConnection {
    type Output = ();
    type Error = Error;
}

/// Tries whether an account works and notes the result. If its list of models does not show that, one word is sent to the
/// default model, which can cost a little.
#[method("tworouter.connections.test", public)]
pub struct TestConnection {
    pub id: ConnectionId,
}
impl Returns for TestConnection {
    type Output = Connection;
    type Error = Error;
}

/// Starts to sign in with a subscription. Open `url`; it ends on a page that does not load.
#[method("tworouter.sign_in.start", public, interactive_only)]
pub struct StartSignIn {
    pub provider: String,
    /// To sign in to an existing one again.
    #[serde(default)]
    pub connection: Option<ConnectionId>,
}
impl Returns for StartSignIn {
    type Output = SignInStarted;
    type Error = Error;
}
#[data]
pub struct SignInStarted {
    pub id: SignInId,
    pub url: String,
}

/// Within 15 minutes, by the same user.
#[method("tworouter.sign_in.finish", public, interactive_only)]
pub struct FinishSignIn {
    pub id: SignInId,
    /// The address of the page that did not load.
    pub address: String,
    /// For a new connection.
    #[serde(default)]
    pub name: Option<String>,
}
impl Returns for FinishSignIn {
    type Output = Saved;
    type Error = Error;
}

/// The saved models of one account, with prices. The id comes from `tworouter.connections.list`.
#[method("tworouter.models.list", public, tool = "read")]
pub struct ListModels {
    pub connection: ConnectionId,
}
impl Returns for ListModels {
    type Output = Vec<ModelInfo>;
    type Error = Error;
}
/// Prices are in US dollars for a million tokens.
#[data]
#[derive(Default)]
pub struct ModelInfo {
    pub id: String,
    pub name: Option<String>,
    pub context: Option<u64>,
    pub max_output: Option<u64>,
    pub thinks: bool,
    /// How much it can be told to think.
    pub efforts: Vec<String>,
    /// `text`, `image`, `audio`, ..
    pub input: Vec<String>,
    pub output: Vec<String>,
    pub price_input: Option<f64>,
    pub price_output: Option<f64>,
    pub price_cached: Option<f64>,
}

/// Asks the provider for its models. This also happens once a day.
#[method("tworouter.models.refresh", public)]
pub struct RefreshModels {
    pub connection: ConnectionId,
}
impl Returns for RefreshModels {
    type Output = ModelsRefreshed;
    type Error = Error;
}
#[data]
pub struct ModelsRefreshed {
    pub models: u32,
    /// The provider gave no list, so the old or a built-in one is used.
    pub warning: Option<String>,
}

/// The models of all accounts. `id` is `<connection>/<model>`, as `tworouter.chat.complete` needs it.
#[method("tworouter.models.all", public, tool = "read")]
pub struct AllModels;
impl Returns for AllModels {
    type Output = Vec<ModelOf>;
    type Error = Error;
}
#[data]
pub struct ModelOf {
    pub id: String,
    pub connection: ConnectionId,
    pub provider: String,
    pub model: ModelInfo,
}

/// What was left of the quotas and balances of all accounts when they were last checked.
#[method("tworouter.quotas.list", public, tool = "read")]
pub struct ListQuotas;
impl Returns for ListQuotas {
    type Output = Vec<ConnectionQuotas>;
    type Error = Error;
}
#[data]
pub struct ConnectionQuotas {
    pub connection: ConnectionId,
    pub quotas: Vec<QuotaInfo>,
    /// In milliseconds since 1970.
    pub checked: Option<i64>,
    pub problem: Option<String>,
}
#[data]
pub struct QuotaInfo {
    /// `5 hours`, `Week`, `Balance`, ..
    pub name: String,
    pub unit: QuotaUnit,
    pub used: Option<f64>,
    pub limit: Option<f64>,
    pub left: Option<f64>,
    /// In milliseconds since 1970.
    pub resets: Option<i64>,
}
#[data]
#[derive(Copy, Eq)]
#[serde(rename_all = "snake_case")]
pub enum QuotaUnit {
    Percent,
    Tokens,
    Credits,
    Usd,
}

/// Asks the providers what is left of quotas and balances. This also happens every 30 minutes.
#[method("tworouter.quotas.refresh", public)]
pub struct RefreshQuotas {
    /// All, if empty.
    #[serde(default)]
    pub connection: Option<ConnectionId>,
}
impl Returns for RefreshQuotas {
    type Output = Vec<ConnectionQuotas>;
    type Error = Error;
}

/// Sums up requests, tokens and costs of AI models, the most used first, or day by day. An API key gets only its own.
#[method("tworouter.usage.report", public, tool = "read")]
pub struct ReportUsage {
    /// Up to 400, with today. Days are in UTC.
    pub days: u32,
    pub by: UsageBy,
    #[serde(default)]
    pub connection: Option<ConnectionId>,
}
impl Returns for ReportUsage {
    type Output = Vec<UsageSum>;
    type Error = Error;
}
#[data]
#[derive(Copy, Eq)]
#[serde(rename_all = "snake_case")]
pub enum UsageBy {
    Day,
    Model,
    Connection,
    User,
    ApiKey,
    Plugin,
}
#[data]
#[derive(Default)]
pub struct UsageSum {
    /// A day such as `2026-01-31`, a model, an id or a plugin. Empty for "none".
    pub key: String,
    /// The connection, also if it was deleted.
    pub name: Option<String>,
    pub requests: u64,
    pub failed: u64,
    pub input: u64,
    pub cached: u64,
    pub output: u64,
    /// In US dollars. What a subscription used is in `worth`.
    pub cost: f64,
    /// What it would have cost with a key.
    pub worth: f64,
    /// Requests to models without a known price.
    pub unpriced: u64,
    pub average_ms: u64,
    /// 95 of 100 took less, roughly.
    pub p95_ms: u64,
}

/// The newest requests to AI models, without their content. They are kept for 90 days. An API key gets only its own.
#[method("tworouter.usage.latest", public, tool = "read")]
pub struct LatestRequests {
    /// Up to 200.
    pub count: u32,
    #[serde(default)]
    pub connection: Option<ConnectionId>,
}
impl Returns for LatestRequests {
    type Output = Vec<RequestInfo>;
    type Error = Error;
}
#[data]
pub struct RequestInfo {
    /// In milliseconds since 1970.
    pub at: i64,
    pub connection: ConnectionId,
    pub connection_name: String,
    pub model: String,
    pub user: Option<UserId>,
    pub api_key: Option<ApiKeyId>,
    pub plugin: Option<String>,
    pub result: RequestResult,
    pub problem: Option<String>,
    pub input: Option<u64>,
    pub output: Option<u64>,
    pub ms: u64,
}
#[data]
#[derive(Copy, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RequestResult {
    Ok,
    Failed,
    /// The caller left.
    Cancelled,
}

/// How often models used which tool, the most used first.
#[method("tworouter.tools.report", public, tool = "read")]
pub struct ReportTools {
    /// Up to 400, with today.
    pub days: u32,
    #[serde(default)]
    pub connection: Option<ConnectionId>,
}
impl Returns for ReportTools {
    type Output = Vec<ToolSum>;
    type Error = Error;
}
#[data]
pub struct ToolSum {
    pub tool: String,
    /// Wanted by a model.
    pub asked: u64,
    /// Told by `tworouter.tools.log`.
    pub ran: u64,
    pub failed: u64,
    pub average_ms: u64,
}

/// For programs that run tools for a model: tells that one ran, for the report.
#[method("tworouter.tools.log", public, tool = false)]
pub struct LogTool {
    pub tool: String,
    pub connection: ConnectionId,
    pub ok: bool,
    pub ms: u64,
}
impl Returns for LogTool {
    type Output = ();
    type Error = Error;
}

/// Sends messages to an AI model and gives its whole reply. `body` and the result look like those of `/v1/chat/completions`. It
/// counts as usage and can cost money.
#[method("tworouter.chat.complete", public)]
pub struct Complete {
    /// With `model` as in `tworouter.models.all`, and `messages`.
    pub body: Value,
}
impl Returns for Complete {
    type Output = Value;
    type Error = Error;
}
/// Sends messages to an AI model and gives its reply piece by piece, as `chat.completion.chunk`.
#[method("tworouter.chat.stream", public, stream)]
pub struct Chat {
    pub body: Value,
}
impl Streams for Chat {
    type Item = Value;
    type Error = Error;
}

/// Turns speech into text. For other plugins; scripts use `/v1/audio/transcriptions`.
#[method("tworouter.audio.transcribe")]
pub struct Transcribe {
    pub model: String,
    pub file_name: String,
    /// Such as `audio/mpeg`.
    pub kind: String,
    pub data: Vec<u8>,
    pub language: Option<String>,
    pub prompt: Option<String>,
}
impl Returns for Transcribe {
    type Output = String;
    type Error = Error;
}

/// A request is over. Has no content of it.
#[event("tworouter.request_done")]
pub struct RequestDone {
    pub connection: ConnectionId,
    pub provider: String,
    pub model: String,
    pub result: RequestResult,
    pub input: Option<u64>,
    pub output: Option<u64>,
    pub ms: u64,
}
/// Somebody has to sign in to this account again.
#[event("tworouter.sign_in_needed")]
pub struct SignInNeeded {
    pub connection: ConnectionId,
    pub name: String,
}
