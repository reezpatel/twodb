//! For the phone that has the SIM: taking over its messages, and sending.
//!
//! No message may go out twice. So before a message is handed to the phone, a note on this phone says that it was begun, and the
//! server agrees that nobody took it back. If the app ends in between, nobody knows, and it is `unsure`.
use crate::{Engage, methods::blocking, store::Edit};
use engage_api::*;
use engage_core::{mail::{country_of, plain_number}, rules::{invalid, not_found, now, sms::{self, WAITS, may_become}, store::{Changes, Rows, save}}};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use twodb_client::RefusedEdit;
use twodb_contract::prelude::*;

/// The note with what this phone does with messages.
const WORK: &str = "engage.sms_work";
/// Another edit may come in while the first is sent.
const TRIES: usize = 3;
/// The note with the last refused edit that was looked at.
const AGAIN: &str = "engage.sms_again";

/// A message in the store of the phone.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PhoneSms {
    pub incoming: bool,
    /// Who wrote it, or everybody who gets it. Of a group, everybody else in it, with the writer first.
    pub numbers: Vec<String>,
    /// In milliseconds since 1970, always the same for the same message.
    pub at: i64,
    pub body: String,
    pub read: bool,
    /// Of one that goes out.
    pub failed: bool,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum SmsReport {
    Sent,
    Delivered,
    /// With the reason, for the user.
    Failed(String),
}

/// What this phone knows about one try to send a message.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
struct Work {
    /// `at` of the message. The user trying again gives it another one.
    at: i64,
    /// The row was there before and says `sending` since, and the server may not have heard that. It has to, before any result.
    asked: bool,
    /// It was handed over for sending. Before, the server may still say no.
    began: bool,
    /// sent, delivered, failed, unsure: what the server still has to hear.
    result: Option<String>,
    problem: Option<String>,
    /// The last result that is in the row. The server may still refuse it.
    said: Option<String>,
}
type AllWork = BTreeMap<Id<SmsRow>, Work>;

fn read_work(tx: &twodb_client::Rows) -> Result<AllWork> {
    match tx.note(WORK)? {
        // Forgetting it could send something twice.
        Some(n) => serde_json::from_str(&n).map_err(Error::internal),
        None => Ok(AllWork::new()),
    }
}
/// Whether [`Engage::take_sms_to_send`] has anything to do for these lines, so that the network is not used for nothing.
pub(crate) fn sms_waits(r: &twodb_client::Rows, lines: &[Id<SmsLineRow>]) -> Result<bool> {
    if read_work(r)?.values().any(|w| !w.began || w.result.is_some()) {
        return Ok(true);
    }
    let r = r.in_spaces(&[]);
    let q = SmsRow::query().filter(SmsRow::STATE.eq("queued")).filter(SmsRow::AT.gt(now() - WAITS));
    Ok(r.all(q)?.iter().any(|s| s.direction == "out" && lines.contains(&s.line_id)))
}
fn write_work(tx: &twodb_client::Tx, mut all: AllWork) -> Result<()> {
    // Nothing that old is sent.
    all.retain(|_, w| w.result.is_some() || w.at > now() - 2 * WAITS);
    tx.set_note(WORK, Some(&serde_json::to_string(&all).map_err(Error::internal)?))
}
pub(crate) fn taken_again(r: &twodb_client::Rows) -> Result<Option<i64>> {
    Ok(r.note(AGAIN)?.and_then(|n| n.parse().ok()))
}
/// The conversation was deleted on the web, while the phone could not know that and a message came in.
pub(crate) fn can_be_taken_again(e: &RefusedEdit) -> Option<SmsRow> {
    if e.at.table != SmsRow::info().full_name() || e.code != "engage.not_found" {
        return None;
    }
    serde_json::from_value(e.row.clone()?).ok()
}

/// Tells the server what became of messages, as far as that is possible now.
fn settle(s: &Edit, tx: &twodb_client::Tx, all: &mut AllWork) -> Result<()> {
    for (id, w) in all.iter_mut() {
        if w.result.is_none() && !w.said.as_ref().is_some_and(|r| ["sent", "delivered"].contains(&&**r)) {
            continue;
        }
        let Some(row) = s.get::<SmsRow>(id)? else {
            w.result = None;
            continue;
        };
        // Nobody knew yet that it was sent, so the user tried again. The server refused what this phone said.
        if row.state == "queued" && w.result.is_none() {
            w.result = w.said.clone();
        }
        let Some(result) = w.result.clone() else { continue };
        if row.state == result {
            (w.said, w.result) = (Some(result), None);
        } else if row.state == "sending" && w.asked && !tx.all_sent() {
            // Both together would look to the server as if it had never been sent.
        } else if may_become(&row.state, &result) {
            let problem = w.problem.clone();
            s.edit(id, |r: &mut SmsRow| (r.state, r.problem) = (result.clone(), problem))?;
            (w.said, w.result) = (Some(result), None);
        } else if row.state == "queued" {
            // The user wanted to try it again, but it went out after all. The server has to hear `sending` before.
            if tx.all_sent() {
                s.edit(id, |r: &mut SmsRow| r.state = "sending".into())?;
                w.asked = true;
            }
        } else if row.state != "sending" {
            // E.g. it was delivered already.
            w.result = None;
        }
    }
    Ok(())
}
fn finish(tx: &twodb_client::Tx, before: &AllWork, all: AllWork) -> Result<()> {
    if *before == all { Ok(()) } else { write_work(tx, all) }
}

fn sorted(numbers: &[String]) -> Vec<String> {
    let mut all = numbers.to_vec();
    all.sort();
    all.dedup();
    all
}
/// Makes the conversation if it is not there.
fn thread_of(s: &Edit, line: &SmsLineRow, numbers: &[String]) -> Result<Id<SmsThreadRow>> {
    let numbers = sorted(numbers);
    let id = SmsThreadRow::id_of(line.id, &numbers);
    if s.get::<SmsThreadRow>(&id)?.is_none() {
        s.insert(&SmsThreadRow {
            id, owner_id: s.user()?, line_id: line.id, numbers: Json(numbers), snippet: String::new(), last_at: 0, last_in_at: 0, place: "inbox".into(), placed_for: 0, seen_at: 0, starred: false,
            muted: false,
        })?;
    }
    Ok(id)
}
/// If Engage sent this message, which the phone has, its id. MMS keep whole seconds only.
fn ours(s: &Edit, thread: Id<SmsThreadRow>, m: &PhoneSms) -> Result<Option<Id<SmsRow>>> {
    let second = m.at - m.at.rem_euclid(1000);
    let q = SmsRow::query().filter(SmsRow::THREAD_ID.eq(thread)).filter(SmsRow::DIRECTION.eq("out")).filter(SmsRow::AT.ge(second)).filter(SmsRow::AT.lt(second + 1000));
    Ok(s.all(q)?.iter().find(|r| r.body == m.body && (r.at == m.at || m.at == second)).map(|r| r.id))
}

impl Engage {
    /// Takes over messages from the phone's own store, all of them or none. New ones as they come in, and at the beginning those
    /// that are there: some hundred at a time, the newest first. Taking one again does nothing, but one that was deleted in Engage
    /// comes back. Gives their ids, in the same order, for [`add_sms_file`](Self::add_sms_file).
    pub fn take_sms(&self, line: Id<SmsLineRow>, messages: &[PhoneSms]) -> Result<Vec<Id<SmsRow>>> {
        self.take_refused_sms()?;
        self.edit(&[], |s, _| {
            let l: SmsLineRow = s.get(&line)?.ok_or_else(not_found)?;
            let country = country_of(&l.number).unwrap_or_default();
            let (mut ids, mut seen) = (vec![], BTreeMap::new());
            for m in messages {
                let numbers: Vec<_> = m.numbers.iter().map(|n| plain_number(n, &country)).filter(|n| !n.is_empty()).collect();
                let Some(first) = numbers.first() else { return Err(invalid("A message needs a number.")) };
                let thread = thread_of(s, &l, &numbers)?;
                let (direction, number, state) = match (m.incoming, m.failed) {
                    (true, _) => ("in", first.clone(), "received"),
                    (false, true) => ("out", sorted(&numbers).join(","), "failed"),
                    (false, false) => ("out", sorted(&numbers).join(","), "sent"),
                };
                let mut id = SmsRow::id_of(line, direction, &number, m.at, &m.body);
                let known = if m.incoming { None } else { ours(s, thread, m)? };
                if let Some(known) = known {
                    id = known;
                } else if s.get::<SmsRow>(&id)?.is_none() {
                    s.insert(&SmsRow {
                        id, owner_id: s.user()?, line_id: line, thread_id: thread, direction: direction.into(), number, body: m.body.clone(), at: m.at, state: state.into(), problem: None, code: None,
                    })?;
                }
                // Whoever answers has read what was before.
                if m.read || !m.incoming {
                    let last = seen.entry(thread).or_insert(m.at);
                    *last = m.at.max(*last);
                }
                ids.push(id);
            }
            for (thread, at) in seen {
                if s.get::<SmsThreadRow>(&thread)?.is_some_and(|t| t.seen_at < at) {
                    s.edit(&thread, |t: &mut SmsThreadRow| t.seen_at = at)?;
                }
            }
            Ok(ids)
        })
    }
    /// If somebody deleted a conversation on the web while the phone was without a network, the server refuses what came in since.
    /// That makes a new conversation.
    fn take_refused_sms(&self) -> Result<()> {
        let all = self.w.refused()?;
        let Some(last) = all.last().map(|e| e.id) else { return Ok(()) };
        let until = self.w.read(taken_again)?.unwrap_or(0);
        if last <= until {
            return Ok(());
        }
        self.edit(&[], |s, tx| {
            for row in all.iter().filter(|e| e.id > until).filter_map(can_be_taken_again) {
                let Some(line) = s.get::<SmsLineRow>(&row.line_id)? else { continue };
                if s.get::<SmsRow>(&row.id)?.is_some() {
                    continue;
                }
                let numbers: Vec<_> = row.number.split(',').map(String::from).collect();
                // Of a group, the others are not known any more.
                let thread_id = thread_of(s, &line, &numbers)?;
                s.insert(&SmsRow { thread_id, ..row })?;
            }
            tx.set_note(AGAIN, Some(&last.to_string()))
        })
    }

    /// For a message written on this phone. It is saved, and has to be sent right after this returns. Also works without a network.
    /// `None` if this message was begun before: then it must not be sent.
    pub fn send_sms_here(&self, r: SendSms) -> Result<Option<SmsRow>> {
        self.edit(&[], |s, tx| {
            if s.get::<SmsRow>(&r.id)?.is_some() {
                return Ok(None);
            }
            let row = sms::send(s, r)?;
            // The server never sees it waiting.
            let row = s.edit(&row.id, |r: &mut SmsRow| r.state = "sending".into())?;
            let mut all = read_work(tx)?;
            all.insert(row.id, Work { at: row.at, began: true, ..Work::default() });
            write_work(tx, all)?;
            Ok(Some(row))
        })
    }
    /// The messages that wait for these lines, which are SIMs in this phone. Each one is saved as `sending`, and has to be sent
    /// right after this returns: it is never given again. It needs the network, as somebody may have taken a message back.
    ///
    /// Write a message that was sent into the store of the phone with its `at`, so that [`take_sms`](Self::take_sms) knows it.
    pub async fn take_sms_to_send(&self, lines: &[Id<SmsLineRow>]) -> Result<Vec<SmsRow>> {
        let lines: BTreeSet<_> = lines.iter().copied().collect();
        // So that nothing is taken that was changed on the web long ago.
        self.w.sync_now().await?;
        let (me, mine) = (self.clone(), lines.clone());
        let asked = blocking(move || {
            me.edit(&[], |s, tx| {
                let before = read_work(tx)?;
                let mut all = before.clone();
                settle(s, tx, &mut all)?;
                let q = SmsRow::query().filter(SmsRow::STATE.eq("queued")).filter(SmsRow::AT.gt(now() - WAITS)).order(SmsRow::AT.asc());
                for row in s.all(q)?.into_iter().filter(|r| r.direction == "out" && mine.contains(&r.line_id)) {
                    // What went out must not go out again. If the user tried again, `at` is another one.
                    if all.get(&row.id).is_some_and(|w| w.result.is_some() || (w.began && w.at == row.at)) {
                        continue;
                    }
                    s.edit(&row.id, |r: &mut SmsRow| r.state = "sending".into())?;
                    all.insert(row.id, Work { at: row.at, asked: true, ..Work::default() });
                }
                let asked = all.values().any(|w| !w.began || w.result.is_some());
                finish(tx, &before, all)?;
                Ok(asked)
            })
        })
        .await?;
        if !asked {
            return Ok(vec![]);
        }
        for _ in 0..TRIES {
            self.w.sync_now().await?;
            let (me, lines) = (self.clone(), lines.clone());
            if let Some(found) = blocking(move || me.begin_sms(&lines)).await? {
                return Ok(found);
            }
        }
        // Next time.
        Ok(vec![])
    }
    /// Those that the server agreed to. `None` if it may not have heard of them yet.
    fn begin_sms(&self, lines: &BTreeSet<Id<SmsLineRow>>) -> Result<Option<Vec<SmsRow>>> {
        self.edit(&[], |s, tx| {
            if !tx.all_sent() {
                return Ok(None);
            }
            let before = read_work(tx)?;
            let mut all = before.clone();
            settle(s, tx, &mut all)?;
            let mut found = vec![];
            for (id, w) in before.iter().filter(|(_, w)| !w.began) {
                let row = s.get::<SmsRow>(id)?.filter(|r| lines.contains(&r.line_id));
                match row {
                    // Still what this phone asked for. If it took too long, it would be a surprise.
                    Some(row) if row.state == "sending" && row.at == w.at && w.at > now() - WAITS => {
                        all.insert(*id, Work { began: true, asked: false, ..w.clone() });
                        found.push(row);
                    }
                    // The server had given up on this phone, but nothing was sent.
                    Some(row) if ["sending", "unsure"].contains(&&*row.state) && row.at == w.at => {
                        let problem = Some("The phone was not connected in time.".into());
                        s.edit(id, |r: &mut SmsRow| (r.state, r.problem) = ("failed".into(), problem))?;
                        all.remove(id);
                    }
                    _ => drop(all.remove(id)),
                }
            }
            found.sort_by_key(|r| (r.at, r.id));
            finish(tx, &before, all)?;
            Ok(Some(found))
        })
    }
    /// What became of a message that this phone sent. For a group, say `Sent` when all of it was sent. Works without a network.
    pub fn report_sms(&self, id: Id<SmsRow>, report: SmsReport) -> Result<()> {
        let (result, problem) = match report {
            SmsReport::Sent => ("sent", None),
            SmsReport::Delivered => ("delivered", None),
            SmsReport::Failed(why) => ("failed", Some(why)),
        };
        self.edit(&[], |s, tx| {
            let mut all = read_work(tx)?;
            let w = all.entry(id).or_insert_with(|| Work { at: now(), ..Work::default() });
            (w.began, w.result, w.problem) = (true, Some(result.into()), problem);
            settle(s, tx, &mut all)?;
            write_work(tx, all)
        })
    }
    /// Once when the app starts, before anything is sent. Whatever was begun and has no answer is `unsure` from now on: only the
    /// user decides whether to try it again. An answer that still comes is taken.
    pub fn sms_after_start(&self) -> Result<Vec<Id<SmsRow>>> {
        self.edit(&[], |s, tx| {
            let before = read_work(tx)?;
            let (mut all, mut found) = (before.clone(), vec![]);
            for (id, w) in all.iter_mut().filter(|(_, w)| w.began && w.result.is_none()) {
                if s.get::<SmsRow>(id)?.is_some_and(|r| r.state == "sending" && r.at == w.at) {
                    (w.result, w.problem) = (Some("unsure".into()), Some("The app stopped while it was being sent.".into()));
                    found.push(*id);
                }
            }
            settle(s, tx, &mut all)?;
            finish(tx, &before, all)?;
            Ok(found)
        })
    }
    /// Adds a SIM of this phone, or changes what is known about it. In one space.
    pub fn save_sms_line(&self, line: SmsLineRow, space: SpaceId) -> Result<()> {
        self.edit(&[space], |s, _| {
            let line = SmsLineRow { owner_id: s.user()?, ..line };
            save(s, line)
        })
    }
}
