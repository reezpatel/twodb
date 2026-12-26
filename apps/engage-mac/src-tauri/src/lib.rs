//! Engage for the Mac. Everything that is not about Engage is in `twodb-app`; mail, calendar and so on are in `engage-client`.
mod events;
mod files;
mod mail;

use engage_client::Engage;
use serde_json::Value;
use std::{sync::Arc, time::{Duration, SystemTime, UNIX_EPOCH}};
use tokio::time::sleep;
use twodb_app::{Kind, Outside, Pending, Plugin, client::Workspace};
use twodb_contract::{Error, Result, SpaceId};

pub const KIND: Kind = Kind {
    plugin: "engage",
    name: "Engage",
    link: "twodb-engage://signed-in",
    links: &["mailto:"],
    // As `Area` in webapp/engage-ui/src/host.ts.
    areas: &[
        ("mail", &["engage__message", "engage__message_body", "engage__attachment", "engage__thread", "engage__thread_label", "engage__draft", "engage__draft_file"]),
        ("calendar", &["engage__calendar", "engage__calendar_member", "engage__event"]),
        ("contacts", &["engage__contact", "engage__contact_value", "engage__contact_group", "engage__contact_in_group"]),
        ("sms", &["engage__sms_line", "engage__sms_thread", "engage__sms", "engage__sms_file"]),
        ("settings", &["engage__account", "engage__identity", "engage__label", "engage__rule", "engage__sender", "engage__preference"]),
    ],
    settings: engage_client::settings,
    open: |w| Arc::new(Here(Engage::new(w))),
};
/// What comes together is told together.
const PAUSE: Duration = Duration::from_millis(500);
/// Snoozed mail comes back, and events begin, without anything being changed.
const EVERY: Duration = Duration::from_secs(20);

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tokio::task::spawn_blocking(f).await.unwrap_or_else(|e| Err(Error::internal(e)))
}
/// One line of what others wrote.
fn short(text: &str, most: usize) -> String {
    let words = text.split(|c: char| c.is_whitespace() || c.is_control()).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ");
    if words.chars().count() > most { words.chars().take(most - 1).chain(['…']).collect() } else { words }
}
/// A notification: title and text.
type Note = (String, String);

/// Engage in one workspace.
struct Here(Engage);
impl Plugin for Here {
    fn workspace(&self) -> &Workspace {
        self.0.workspace()
    }
    fn call<'a>(&'a self, method: &'a str, params: Value, spaces: &'a [SpaceId]) -> Pending<'a, Result<Value>> {
        Box::pin(async move {
            match method {
                "engage.attachment.open" => files::attachment(self.workspace(), params).await.map(Value::String),
                "engage.message.original" => files::original(self.workspace(), params).await.map(Value::String),
                _ => self.0.call_json_in(method, params, spaces).await,
            }
        })
    }
    /// Tells of new mail and of events, also while the window is closed, and counts unread mail.
    fn run(self: Arc<Self>, out: Outside) -> Pending<'static, ()> {
        Box::pin(async move {
            let mail = async {
                let Ok(mut changes) = self.workspace().watch(&["engage__message", "engage__thread", "engage__account"]) else { return };
                let mut news = mail::News::default();
                loop {
                    let w = self.workspace().clone();
                    let looked = blocking(move || {
                        let (synced, mut news) = (w.state().last_sync.is_some(), news);
                        let found = w.read(|r| news.look(r, now(), synced));
                        Ok((found, news))
                    });
                    let Ok((found, after)) = looked.await else { return };
                    news = after;
                    match found {
                        Ok(f) => {
                            out.badge(f.unread);
                            f.notes.iter().for_each(|(title, text)| out.notify(title, text));
                        }
                        Err(e) => tracing::warn!(detail = e.detail, "new mail cannot be told: {e}"),
                    }
                    tokio::select! {
                        t = changes.next() => if t.is_none() { return },
                        _ = sleep(EVERY) => {}
                    }
                    sleep(PAUSE).await;
                }
            };
            let events = async {
                let mut soon = events::Soon::default();
                loop {
                    for (title, text) in soon.look(&self.0, now()).await {
                        out.notify(&title, &text);
                    }
                    sleep(EVERY).await;
                }
            };
            // The mail ends when the workspace is gone.
            tokio::select! {
                _ = mail => {}
                _ = events => {}
            }
        })
    }
}

#[cfg(feature = "window")]
pub fn run() {
    use twodb_app::window::{Entry, Window};
    const fn e(id: &'static str, text: &'static str, keys: &'static str) -> Entry {
        Entry { id, text, keys: Some(keys) }
    }
    // As `Order` in webapp/engage-ui/src/parts/orders.ts.
    const MENU: &[(&str, &[Entry])] = &[
        ("File", &[e("write", "New Mail", "CmdOrCtrl+N"), e("look", "Look for New Mail", "CmdOrCtrl+R")]),
        ("Edit", &[e("search", "Search…", "CmdOrCtrl+F")]),
        ("Go", &[e("mail", "Mail", "CmdOrCtrl+1"), e("calendar", "Calendar", "CmdOrCtrl+2"), e("contacts", "Contacts", "CmdOrCtrl+3"), e("sms", "SMS", "CmdOrCtrl+4")]),
        ("Window", &[e("keys", "Keyboard Shortcuts", "CmdOrCtrl+/")]),
    ];
    Window { kind: KIND, menu: MENU }.run(tauri::generate_context!())
}

#[cfg(test)]
mod tests {
    use super::*;
    use engage_client::api;
    use std::collections::BTreeSet;
    use twodb_contract::ContractInfo;

    #[test]
    fn each_table_belongs_to_one_part_of_the_screens() {
        let synced: BTreeSet<String> = api::Contract::TABLES.iter().map(|t| t()).filter(|t| t.sync).map(|t| t.full_name()).collect();
        let told: Vec<&str> = KIND.areas.iter().flat_map(|a| a.1).copied().collect();
        assert_eq!(told.iter().map(|t| t.to_string()).collect::<BTreeSet<_>>(), synced);
        assert_eq!(told.len(), synced.len(), "one is there twice");
    }
    #[test]
    fn one_line() {
        assert_eq!(short(" a\n\tb\u{0} c ", 10), "a b c");
        assert_eq!(short("abcdef", 6), "abcdef");
        assert_eq!(short("abcdefg", 6), "abcde…");
    }
}
