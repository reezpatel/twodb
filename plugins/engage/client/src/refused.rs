//! What the server did not accept. It is undone already.
use crate::{Engage, sms::taken_again, store::Copy};
use engage_api::*;
use engage_core::rules::store::Rows;
use serde::Serialize;
use twodb_client::RowAt;
use twodb_contract::prelude::*;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Refused {
    /// For [`Engage::dismiss_refused`].
    pub id: i64,
    /// Where it is.
    pub at: RowAt,
    /// The table: thread, draft, event, contact, sms and so on.
    pub what: String,
    /// The subject, title or name. For a new one that was refused, what it had. `None` if that is gone.
    pub name: Option<String>,
    pub code: String,
    /// Why, for the user.
    pub message: String,
    /// In milliseconds since 1970.
    pub time: i64,
    /// The row as it was on this device, for showing or copying what is lost: a draft with its text, or an event. None if the
    /// user deleted it.
    pub row: Option<serde_json::Value>,
}

fn name_of(s: &impl Rows, at: &RowAt, what: &str) -> Result<Option<String>> {
    let Some(first) = at.key.first() else { return Ok(None) };
    macro_rules! find {
        ($row:ty, $name:ident) => {
            match first.parse() {
                Ok(id) => s.get::<$row>(&id)?.map(|r| r.$name),
                Err(_) => None,
            }
        };
    }
    Ok(match what {
        "account" | "identity" => find!(AccountRow, address),
        "label" => find!(LabelRow, name),
        "thread" | "thread_label" => find!(ThreadRow, subject),
        "message" => find!(MessageRow, subject),
        "draft" | "draft_file" => find!(DraftRow, subject),
        "rule" => find!(RuleRow, name),
        "sender" => find!(SenderRow, address),
        "calendar" | "calendar_member" => find!(CalendarRow, name),
        "event" => find!(EventRow, title),
        "contact" | "contact_value" | "contact_in_group" => find!(ContactRow, name),
        "contact_group" => find!(ContactGroupRow, name),
        "sms_line" => find!(SmsLineRow, phone),
        "sms_thread" => match first.parse() {
            Ok(id) => s.get::<SmsThreadRow>(&id)?.map(|t| t.numbers.0.join(", ")),
            Err(_) => None,
        },
        "sms" => find!(SmsRow, number),
        _ => None,
    })
}

impl Engage {
    /// The oldest first. They stay until they are dismissed, also over a restart. `State::refused` says how many there are.
    pub fn refused(&self) -> Result<Vec<Refused>> {
        let all = self.w.refused()?;
        self.w.read(|r| {
            let (rows, mut found, again) = (r.in_spaces(&[]), vec![], taken_again(r)?);
            for e in all {
                let Some(what) = e.at.table.strip_prefix("engage__").map(String::from) else { continue };
                if again.is_some_and(|a| e.id <= a) && crate::sms::can_be_taken_again(&e).is_some() {
                    continue;
                }
                let had = |column: &str| e.row.as_ref()?.get(column)?.as_str().filter(|t| !t.is_empty()).map(String::from);
                let name = name_of(&Copy(&rows), &e.at, &what)?.filter(|n| !n.is_empty()).or_else(|| ["title", "subject", "name", "number", "address"].iter().find_map(|c| had(c)));
                found.push(Refused { id: e.id, what, at: e.at, name, code: e.code, message: e.message, time: e.time, row: e.row });
            }
            Ok(found)
        })
    }
    /// The user has seen this one and all before it.
    pub fn dismiss_refused(&self, id: i64) -> Result<()> {
        self.w.dismiss_refused(id)
    }
}
