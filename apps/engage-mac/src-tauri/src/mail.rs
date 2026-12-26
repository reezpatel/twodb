//! Which mails the user is told about, and how many are unread.
use crate::{Note, short};
use engage_client::api::{AccountRow, MessageRow, Person, ThreadRow};
use std::collections::{HashMap, HashSet};
use twodb_app::client::Rows;
use twodb_contract::{Id, Result, Row};

/// Older ones are no news, e.g. after a week without a network.
const NEW: i64 = 24 * 3_600_000;
/// More than these are told in one.
const EACH: usize = 3;

#[derive(Default)]
pub struct News {
    /// Every mail of the last day that was here at the last look. None before the first one.
    known: Option<HashSet<Id<MessageRow>>>,
    /// To whom the user has written, in so many mails.
    wrote_to: (u64, HashSet<String>),
}
#[derive(Debug, Default, PartialEq)]
pub struct Found {
    pub notes: Vec<Note>,
    pub unread: u32,
}

impl News {
    /// Without `synced`, the first download is still going on, and nothing in it is new.
    pub fn look(&mut self, r: &Rows, now: i64, synced: bool) -> Result<Found> {
        if !synced {
            return Ok(Found::default());
        }
        let recent = r.all(MessageRow::query().filter(MessageRow::OWNER_ID.eq(r.user())).filter(MessageRow::AT.gt(now - NEW)).order(MessageRow::AT.asc()))?;
        let before = self.known.replace(recent.iter().map(|m| m.id).collect());
        let mut fresh = vec![];
        if let Some(before) = before {
            let accounts: HashMap<_, _> = r.all(AccountRow::query().all_spaces())?.into_iter().map(|a| (a.id, a)).collect();
            for m in recent.into_iter().filter(|m| !before.contains(&m.id)) {
                if let Some(a) = accounts.get(&m.account_id)
                    && self.tells(r, a, &m)?
                {
                    fresh.push(m);
                }
            }
        }
        Ok(Found { notes: notes(&fresh), unread: unread(r, now)? })
    }
    fn tells(&mut self, r: &Rows, a: &AccountRow, m: &MessageRow) -> Result<bool> {
        // What was there before the account was added is not new.
        if m.direction != "in" || m.trashed || m.at < a.created_at || a.notify == "none" {
            return Ok(false);
        }
        let Some(t) = r.get::<ThreadRow>(&m.thread_id)? else { return Ok(false) };
        if t.place != "inbox" || t.muted || m.at <= t.seen_at {
            return Ok(false);
        }
        Ok(a.notify != "important" || self.wrote_to(r, &m.sender.0)?)
    }
    fn wrote_to(&mut self, r: &Rows, p: &Person) -> Result<bool> {
        let sent = || MessageRow::query().filter(MessageRow::OWNER_ID.eq(r.user())).filter(MessageRow::DIRECTION.eq("out"));
        let (count, all) = &mut self.wrote_to;
        // Not by their time: old ones arrive later than new ones while an account is imported.
        let now = r.count(sent())?;
        if now != *count {
            *count = now;
            *all = r.all(sent())?.iter().flat_map(|m| [&m.recipients.0, &m.cc.0, &m.bcc.0]).flatten().map(|p| p.address.to_lowercase()).collect();
        }
        Ok(all.contains(&p.address.to_lowercase()))
    }
}

fn from(m: &MessageRow) -> String {
    let p = &m.sender.0;
    // If it is probably somebody else, the name must not deceive.
    let name = if m.verified == "fail" || p.name.trim().is_empty() { &p.address } else { &p.name };
    short(name, 60)
}
fn notes(fresh: &[MessageRow]) -> Vec<Note> {
    if fresh.len() > EACH {
        let mut names: Vec<String> = vec![];
        for m in fresh.iter().rev() {
            let n = from(m);
            if !names.contains(&n) {
                names.push(n);
            }
        }
        return vec![(format!("{} new mails", fresh.len()), short(&format!("From {}", names.join(", ")), 200))];
    }
    let text = |m: &MessageRow| {
        let subject = short(&m.subject, 120);
        let all = [if subject.is_empty() { "Without a subject".into() } else { subject }, short(&m.snippet, 160)];
        all.into_iter().filter(|t| !t.is_empty()).collect::<Vec<_>>().join("\n")
    };
    fresh.iter().map(|m| (from(m), text(m))).collect()
}
/// Conversations in the inbox with something new, as `engage.start` counts them, in all spaces.
fn unread(r: &Rows, now: i64) -> Result<u32> {
    let mine = || ThreadRow::query().filter(ThreadRow::OWNER_ID.eq(r.user())).filter(ThreadRow::LAST_IN_AT.gt_column(ThreadRow::SEEN_AT));
    let inbox = r.count(mine().filter(ThreadRow::PLACE.eq("inbox")).filter(ThreadRow::SNOOZED_UNTIL.is_null()))?;
    // Their time has come, but the server has not said so yet.
    let back = r.count(mine().filter(ThreadRow::SNOOZED_UNTIL.le(now)).filter(ThreadRow::PLACE.ne("spam")).filter(ThreadRow::PLACE.ne("trash")))?;
    Ok((inbox + back) as u32)
}
