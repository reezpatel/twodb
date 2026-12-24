//! A provider brings mail in and sends it. Calendars and contacts are optional.
use async_trait::async_trait;
use bytes::Bytes;
use serde::{Deserialize, Serialize};
use std::fmt;

pub mod google;
pub mod imap;

pub type Result<T, E = ProviderError> = std::result::Result<T, E>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProviderError {
    /// The user has to sign in again.
    SignIn,
    Later { seconds: u64 },
    /// The provider forgot what the cursor means. Compare all ids.
    CursorGone,
    /// Trying again would not help.
    Refused { why: String },
    Connection { why: String },
}
impl fmt::Display for ProviderError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            Self::SignIn => write!(f, "Sign in to this account again."),
            Self::Later { seconds } => write!(f, "The provider asks to wait {seconds} seconds."),
            Self::CursorGone => write!(f, "The provider forgot where we were."),
            Self::Refused { why } => write!(f, "The provider refused this: {why}"),
            Self::Connection { why } => write!(f, "The provider cannot be reached: {why}"),
        }
    }
}
impl std::error::Error for ProviderError {}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Place {
    Inbox,
    Sent,
    Spam,
    Trash,
    /// Everything else.
    Archive,
}
/// The mail as it is, and what the provider knows about it.
#[derive(Debug, Clone)]
pub struct Raw {
    pub remote_id: String,
    pub bytes: Bytes,
    pub place: Place,
    /// Milliseconds since 1970.
    pub at: i64,
    pub read: bool,
}
#[derive(Debug, Clone, Default)]
pub struct Batch {
    pub mails: Vec<Raw>,
    /// More pages follow.
    pub next: Option<String>,
    /// Save it once the mails are saved.
    pub cursor: Option<String>,
    pub total: Option<u64>,
}
/// A finished mail. `recipients` also has those in Bcc, which the mail itself does not.
#[derive(Debug, Clone)]
pub struct Outgoing {
    pub header_id: String,
    pub sender: String,
    pub recipients: Vec<String>,
    pub bytes: Bytes,
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Sent {
    Yes { remote_id: Option<String> },
    /// The connection broke after the mail was handed over.
    Unsure,
}

/// One account. It holds its own access.
#[async_trait]
pub trait Mail: Send + Sync {
    /// Everything after the cursor. Without one: no mail, only a cursor for now.
    async fn new(&self, cursor: Option<&str>) -> Result<Batch>;
    /// One page of old mail, the newest first.
    async fn old(&self, page: Option<&str>) -> Result<Batch>;
    /// All ids, for comparing after `CursorGone`.
    async fn ids(&self, page: Option<&str>) -> Result<(Vec<String>, Option<String>)>;
    async fn get(&self, remote_id: &str) -> Result<Option<Raw>>;
    async fn send(&self, mail: &Outgoing) -> Result<Sent>;
    /// Whether this mail was sent already. `None`: this cannot be found out.
    async fn was_sent(&self, header_id: &str) -> Result<Option<bool>>;
    /// Returns `true` when something is new. `false`: cannot wait, so ask regularly.
    async fn wait(&self) -> Result<bool>;
}
