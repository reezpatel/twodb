//! What the server did not accept. It is undone already.
use crate::{Cord, methods::ours};
use cord_api::*;
use serde::Serialize;
use serde_json::Value as Json;
use twodb_client::{RefusedEdit, RowAt};
use twodb_contract::prelude::*;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Refused {
    /// For [`Cord::dismiss_refused`].
    pub id: i64,
    pub at: RowAt,
    /// The table: message, attachment, chat, member, person or preference.
    pub what: String,
    /// The chat, also if it is not on this device any more.
    pub chat: Option<Id<ChatRow>>,
    /// The title of a group, if it is known.
    pub name: Option<String>,
    pub code: String,
    /// Why, for the user.
    pub message: String,
    /// In milliseconds since 1970.
    pub time: i64,
    /// The text of a message that is lost, so that it can be copied or sent again.
    pub text: Option<String>,
    /// The row as it was on this device. None if the user deleted it.
    pub row: Option<Json>,
}

/// What nobody has to know: a reaction or star on something that is gone, or how far somebody has read in a chat they are not
/// in any more.
fn is_silent(r: &RefusedEdit) -> bool {
    let what = r.at.table.strip_prefix("cord__");
    was_sent_after_all(r) || what.is_none_or(|w| ["reaction", "star", "receipt", "my_chat", "my_thread", "pin"].contains(&w) && ["cord.deleted", "cord.not_found", "not_found", "forbidden"].contains(&&*r.code))
}
/// The user deleted a message that seemed not to be sent.
pub(crate) fn was_sent_after_all(r: &RefusedEdit) -> bool {
    r.at.table == "cord__message" && r.code == "cord.never" && r.row.is_none()
}

impl Cord {
    /// The oldest first. They stay until they are dismissed, also over a restart. Use this and not `State::refused` to tell the
    /// user how many there are: some do not matter to anybody.
    pub fn refused(&self) -> Result<Vec<Refused>> {
        let all = self.w.refused()?;
        self.w.read(|rows| {
            let mut found = vec![];
            for r in all.into_iter().filter(|r| !is_silent(r)) {
                let what = r.at.table.trim_start_matches("cord__").to_string();
                let column = |c: &str| r.row.as_ref()?.get(c)?.as_str().map(String::from);
                let first = r.at.key.first();
                let chat = if ["chat", "member", "pin", "receipt"].contains(&&*what) { first.cloned() } else { column("chat_id") }.and_then(|c| c.parse().ok());
                let there = chat.map_or(Ok(None), |c| rows.get::<ChatRow>(&c))?.map(|c| c.title).or_else(|| column("title"));
                let e = ours(Error::new(r.code.clone(), r.message.clone()));
                found.push(Refused {
                    id: r.id, chat, name: there.filter(|t| !t.is_empty()), code: e.code.to_string(), message: e.message.to_string(), time: r.time,
                    text: column("text").filter(|t| !t.is_empty()), what, at: r.at, row: r.row,
                });
            }
            Ok(found)
        })
    }
    /// The user has seen this one and all before it.
    pub fn dismiss_refused(&self, id: i64) -> Result<()> {
        self.w.dismiss_refused(id)
    }
    /// Only what comes before the first one that matters, as they can only be dismissed in order.
    pub(crate) fn forget_silent(&self) -> Result<()> {
        match self.w.refused()?.iter().take_while(|r| is_silent(r)).last() {
            Some(r) => self.w.dismiss_refused(r.id),
            None => Ok(()),
        }
    }
}
