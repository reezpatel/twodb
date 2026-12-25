//! A provider brings mail in and sends it. Calendars and contacts are optional.
use async_trait::async_trait;
use bytes::Bytes;
use serde::{Deserialize, Serialize};
use std::fmt;

pub mod google;
pub mod imap;
pub mod link;

pub type Result<T, E = ProviderError> = std::result::Result<T, E>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProviderError {
    /// The user has to sign in again.
    SignIn,
    /// The user has not allowed this part, e.g. calendars. The rest works.
    NotAllowed,
    Later { seconds: u64 },
    /// The provider forgot what the cursor means. Compare all ids.
    CursorGone,
    /// An event or contact was changed there meanwhile. Read it again first.
    Changed,
    /// Trying again would not help.
    Refused { why: String },
    Connection { why: String },
}
impl ProviderError {
    /// For logs. The text can have words of the server in it, and with them addresses or names of folders.
    pub fn code(&self) -> &'static str {
        match self {
            Self::SignIn => "sign_in",
            Self::NotAllowed => "not_allowed",
            Self::Later { .. } => "later",
            Self::CursorGone => "cursor_gone",
            Self::Changed => "changed",
            Self::Refused { .. } => "refused",
            Self::Connection { .. } => "connection",
        }
    }
}
impl fmt::Display for ProviderError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            Self::SignIn => write!(f, "Sign in to this account again."),
            Self::NotAllowed => write!(f, "The access to this was not allowed."),
            Self::Later { seconds } => write!(f, "The provider asks to wait {seconds} seconds."),
            Self::CursorGone => write!(f, "The provider forgot where we were."),
            Self::Changed => write!(f, "This was changed at the provider meanwhile."),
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
    /// More pages follow. From `new`, it is the same as `cursor` and means: ask again at once.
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
    /// `header_id` is the `Message-ID` it has now, if the provider replaced ours. Replies refer to that one.
    Yes { remote_id: Option<String>, header_id: Option<String> },
    /// The connection broke after the mail was handed over.
    Unsure,
}

/// One account. It holds its own access.
#[async_trait]
pub trait Mail: Send + Sync {
    /// Everything after the cursor. Without one: no mail, only a cursor for now.
    async fn new(&self, cursor: Option<&str>) -> Result<Batch>;
    /// One page of old mail, the newest first. Take the first cursor from `new` before, so nothing is missed in between.
    async fn old(&self, page: Option<&str>) -> Result<Batch>;
    /// All ids, for comparing after `CursorGone`.
    async fn ids(&self, page: Option<&str>) -> Result<(Vec<String>, Option<String>)>;
    async fn get(&self, remote_id: &str) -> Result<Option<Raw>>;
    async fn send(&self, mail: &Outgoing) -> Result<Sent>;
    /// Whether this mail was sent already, in the last three days. `None`: this cannot be found out, so it must not be sent again without asking.
    async fn was_sent(&self, header_id: &str) -> Result<Option<bool>>;
    /// Returns `true` when something is new, or may be, as after connecting. `false`: cannot wait, so ask regularly.
    async fn wait(&self) -> Result<bool>;
}

/// What changed after a cursor. Without a cursor it is everything there is.
#[derive(Debug, Clone, PartialEq)]
pub struct Changes<T> {
    pub items: Vec<Change<T>>,
    /// Save it once the items are saved.
    pub cursor: String,
    /// Ask again at once with this cursor.
    pub more: bool,
}
#[derive(Debug, Clone, PartialEq)]
pub enum Change<T> {
    /// New or changed.
    Saved(T),
    /// Deleted. This is its id at the provider.
    Gone(String),
}
/// Something at the provider. `etag` changes with it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Remote<T> {
    pub id: String,
    pub etag: String,
    pub item: T,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Calendar {
    pub id: String,
    pub name: String,
    /// `#rrggbb`
    pub color: String,
    pub time_zone: String,
    pub read_only: bool,
    /// The main one of the account.
    pub main: bool,
    /// Minutes before, for events without their own.
    pub reminders: Vec<u32>,
}
/// Times are milliseconds since 1970.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Event {
    /// The id the event has in every calendar program. The provider makes it for new ones.
    pub uid: String,
    pub title: String,
    pub description: String,
    pub location: String,
    pub link: Option<String>,
    /// For whole days: midnight UTC of the first day, and of the day after the last one.
    pub all_day: bool,
    pub starts_at: i64,
    pub ends_at: i64,
    pub time_zone: String,
    /// RRULE, e.g. `FREQ=WEEKLY;BYDAY=MO`
    pub repeats: Option<String>,
    /// Starts of the occurrences that are left out.
    pub skipped: Vec<i64>,
    /// One changed occurrence: the id of its series at the provider, and when it should have started.
    /// One that is left out has the state `Cancelled`.
    pub series: Option<String>,
    pub instead_of: Option<i64>,
    pub state: EventState,
    pub busy: bool,
    pub organizer: Option<Person>,
    pub guests: Vec<Guest>,
    /// Minutes before. `None`: those of the calendar.
    pub reminders: Option<Vec<u32>>,
    pub edited_at: i64,
}
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum EventState {
    #[default]
    Confirmed,
    Tentative,
    Cancelled,
}
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Person {
    pub name: String,
    pub address: String,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Guest {
    pub person: Person,
    pub answer: Answer,
    pub optional: bool,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Answer {
    Waiting,
    Yes,
    No,
    Maybe,
}

/// The calendars of one account. `tell` sends mails to the guests.
#[async_trait]
pub trait Calendars: Send + Sync {
    async fn calendars(&self) -> Result<Vec<Calendar>>;
    async fn changes(&self, calendar: &str, cursor: Option<&str>) -> Result<Changes<Remote<Event>>>;
    /// One event as it is now. `None` if it is gone.
    async fn get(&self, calendar: &str, id: &str) -> Result<Option<Remote<Event>>>;
    /// The id a new event with this `uid` gets, if that is known before. So it is found again if the answer gets lost.
    fn new_id(&self, uid: &str) -> Option<String>;
    /// Doing it twice with the same `uid` makes only one event. With `series`, it changes one occurrence.
    async fn insert(&self, calendar: &str, event: &Event, tell: bool) -> Result<Remote<Event>>;
    /// `etag` is that of the event as we know it. `Changed` if it is another one by now.
    async fn change(&self, calendar: &str, id: &str, etag: Option<&str>, event: &Event, tell: bool) -> Result<Remote<Event>>;
    /// Fine if it is gone already.
    async fn delete(&self, calendar: &str, id: &str, etag: Option<&str>, tell: bool) -> Result<()>;
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Contact {
    pub name: String,
    pub first_name: String,
    pub last_name: String,
    pub company: String,
    pub job: String,
    pub notes: String,
    /// `1990-05-31`, or `--05-31` without a year.
    pub birthday: Option<String>,
    /// Address of the picture. It cannot be changed here.
    pub photo: Option<String>,
    pub starred: bool,
    pub values: Vec<ContactValue>,
    /// Ids of groups at the provider.
    pub groups: Vec<String>,
    pub edited_at: i64,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContactValue {
    pub kind: ValueKind,
    pub label: String,
    pub value: String,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ValueKind {
    Email,
    Phone,
    Address,
    Web,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Group {
    pub id: String,
    pub name: String,
}

/// The contacts of one account.
#[async_trait]
pub trait Contacts: Send + Sync {
    async fn groups(&self) -> Result<Vec<Group>>;
    async fn changes(&self, cursor: Option<&str>) -> Result<Changes<Remote<Contact>>>;
    /// One contact as it is now. `None` if it is gone.
    async fn get(&self, id: &str) -> Result<Option<Remote<Contact>>>;
    /// After `Connection` it may be there nevertheless. `changes` tells.
    async fn insert(&self, contact: &Contact) -> Result<Remote<Contact>>;
    async fn change(&self, id: &str, etag: Option<&str>, contact: &Contact) -> Result<Remote<Contact>>;
    async fn delete(&self, id: &str) -> Result<()>;
}

/// How much one page of mail has at most. A single larger mail comes alone.
#[derive(Debug, Clone, Copy)]
pub struct PageSize {
    pub mails: usize,
    pub bytes: u64,
}
impl Default for PageSize {
    fn default() -> Self {
        PageSize { mails: 50, bytes: 20 << 20 }
    }
}

fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}
fn random<const N: usize>() -> [u8; N] {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).expect("the system has random numbers");
    bytes
}
fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ").chars().filter(|c| !c.is_control()).collect()
}
/// Text from a server, for showing: one line, not too long.
fn short(text: &str) -> String {
    let text = one_line(text);
    if text.chars().count() > 300 { text.chars().take(300).chain(['…']).collect() } else { text }
}
/// Some servers repeat what they did not like, with the password in it. `text` comes from `short`, so a secret may be cut at its end.
fn hide(text: &mut String, secrets: &[&str]) {
    let has = |s: &str| {
        let s = one_line(s);
        let cut = text.strip_suffix('…').is_some_and(|t| s.char_indices().skip(3).any(|(i, _)| t.ends_with(&s[..i])));
        !s.is_empty() && (cut || text.contains(&s))
    };
    if secrets.iter().any(|s| has(s)) {
        *text = "something with the password in it".into();
    }
}
/// `Retry-After` in seconds, or as a date. Never longer than a day, whatever a server says.
fn retry_after(text: &str) -> Option<u64> {
    let text = text.trim();
    let date = || chrono::DateTime::parse_from_rfc2822(text).or_else(|_| chrono::DateTime::parse_from_rfc3339(text)).ok();
    let seconds = text.parse().ok().or_else(|| Some((date()?.timestamp_millis() - now()).max(0) as u64 / 1000 + 1))?;
    Some(seconds.clamp(1, 86_400))
}
/// What the address check or a connection said.
fn from_twodb(e: twodb_http::Problem) -> ProviderError {
    match &*e.code {
        "address.private" | "address.invalid" | "certificate.not_allowed" | "certificate.fingerprint" => ProviderError::Refused { why: e.message.into() },
        _ => ProviderError::Connection { why: e.message.into() },
    }
}
/// Never has the address in it, as some contain a secret.
fn from_reqwest(e: twodb_http::reqwest::Error) -> ProviderError {
    let mut source: Option<&dyn std::error::Error> = Some(&e);
    while let Some(s) = source {
        if s.to_string().contains("(address.private)") {
            return ProviderError::Refused { why: "This address is in the network of the server.".into() };
        }
        source = s.source();
    }
    let why = if e.is_timeout() { "it took too long" } else if e.is_connect() { "no connection" } else { "the connection broke" };
    ProviderError::Connection { why: why.into() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secrets_in_what_a_server_says() {
        let after = |text: &str, secret: &str| {
            let mut t = short(text);
            hide(&mut t, &["", secret]);
            t
        };
        let hidden = "something with the password in it";
        assert_eq!(after("wrong password", "my pass"), "wrong password");
        assert_eq!(after("what is\r\nLOGIN me my  pass?", "my  pass"), hidden, "spaces");
        for before in 280..300 {
            let said = after(&format!("{}{}", "-".repeat(before), "abcdefghijklmnopqrstuvwxyzäöü"), "abcdefghijklmnopqrstuvwxyzäöü");
            assert!(!said.contains("abcd"), "{before}: {said}");
        }
        assert_eq!(after(&"long ".repeat(100), "secret").chars().count(), 301);
    }
    #[test]
    fn when_to_try_again() {
        assert_eq!([" 77 ", "0", "99999999999", "soon", "-5", "Wed, 21 Oct 2015 07:28:00 GMT"].map(retry_after), [Some(77), Some(1), Some(86_400), None, None, Some(1)]);
        let soon = chrono::Utc::now() + chrono::Duration::seconds(100);
        for text in [soon.to_rfc2822(), soon.to_rfc3339()] {
            assert!((99..=101).contains(&retry_after(&text).unwrap()), "{text}");
        }
    }
}
