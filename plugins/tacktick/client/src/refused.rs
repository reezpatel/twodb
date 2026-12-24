//! What the server did not accept. It is undone already.
use crate::{Tacktick, store::Copy};
use serde::Serialize;
use std::collections::HashMap;
use tacktick_api::*;
use tacktick_core::{find, store::Rows};
use twodb_client::RowAt;
use twodb_contract::prelude::*;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Refused {
    /// For [`Tacktick::dismiss_refused`].
    pub id: i64,
    /// Where it is.
    pub at: RowAt,
    /// The table: board, status, ticket, comment, habit and so on.
    pub what: String,
    /// The ticket, if it is about one that is still here.
    pub ticket: Option<Id<TicketRow>>,
    /// `TT-42 Pay rent`, or the name of the board or habit. For a new one that was refused, the name it had. None if that is
    /// gone.
    pub name: Option<String>,
    pub code: String,
    /// Why, for the user.
    pub message: String,
    /// In milliseconds since 1970.
    pub time: i64,
    /// The row as it was on this device, for showing or copying what is lost: a ticket with its description, or a comment with
    /// its text. None if the user deleted it.
    pub row: Option<serde_json::Value>,
}

fn names(s: &impl Rows, at: &RowAt, what: &str) -> Result<(Option<Id<TicketRow>>, Option<String>)> {
    let first = || at.key.first();
    if what == "ticket" || what.starts_with("ticket_") && what != "ticket_type" || ["comment", "checklist_item"].contains(&what) {
        let Some(t) = first().and_then(|k| k.parse().ok()).map(|id| s.get::<TicketRow>(&id)).transpose()?.flatten() else { return Ok((None, None)) };
        let name = s.get::<BoardRow>(&t.board_id)?.and_then(|b| find::name_of(&t, &b));
        return Ok((Some(t.id), Some(name.map_or(t.title.clone(), |n| format!("{n} {}", t.title)))));
    }
    if what.starts_with("habit") {
        let h = first().and_then(|k| k.parse().ok()).map(|id| s.get::<HabitRow>(&id)).transpose()?.flatten();
        return Ok((None, h.map(|h| h.name)));
    }
    let b = first().and_then(|k| k.parse().ok()).map(|id| s.get::<BoardRow>(&id)).transpose()?.flatten();
    Ok((None, b.map(|b| b.name)))
}

impl Tacktick {
    /// The oldest first. They stay until they are dismissed, also over a restart. `State::refused` says how many there are.
    pub fn refused(&self) -> Result<Vec<Refused>> {
        let all = self.w.refused()?;
        self.w.read(|r| {
            let (rows, mut found) = (r.in_spaces(&[]), vec![]);
            // A new ticket, and what belongs to it, which is refused too.
            let titles: HashMap<_, _> = all.iter().filter(|e| e.at.table == "tacktick__ticket").filter_map(|e| Some((e.at.key.clone(), e.row.as_ref()?["title"].as_str()?.to_string()))).collect();
            for e in all {
                let Some(what) = e.at.table.strip_prefix("tacktick__") else { continue };
                let (ticket, name) = names(&Copy(&rows), &e.at, what)?;
                let had = |column: &str| e.row.as_ref()?.get(column)?.as_str().map(String::from);
                let name = name.or_else(|| match what {
                    "board" | "habit" => had("name"),
                    _ => titles.get(&e.at.key[..1]).cloned(),
                });
                found.push(Refused { id: e.id, what: what.into(), at: e.at.clone(), ticket, name, code: e.code, message: e.message, time: e.time, row: e.row });
            }
            Ok(found)
        })
    }
    /// The user has seen this one and all before it.
    pub fn dismiss_refused(&self, id: i64) -> Result<()> {
        self.w.dismiss_refused(id)
    }
}
