//! The copy on the device, as the rules in `engage-core` want to see it.
//!
//! The server gets everything that was deleted here first, then the other edits, table by table. What it does itself after an
//! edit beats older edits of the same column. So some things cannot be done as long as older edits wait: [`SEND_FIRST`].
use engage_api::*;
use engage_core::rules::store::{Also, Changes, Part, Rows, Table, needs_server};
use std::{any::Any, cell::{Cell, RefCell}, collections::BTreeSet};
use twodb_contract::{Query, Row, prelude::*};

/// The note with what unsent edits are about.
const BUSY: &str = "engage.busy";
/// Everything has to be sent first, then it can be tried again. The methods do that by themselves.
pub(crate) const SEND_FIRST: &str = "engage.send_first";

pub(crate) struct Copy<'a>(pub &'a twodb_client::Rows<'a>);

/// A transaction. What the user may not do is refused here already, as the server would do later.
pub(crate) struct Edit<'a> {
    tx: &'a twodb_client::Tx<'a>,
    busy: RefCell<BTreeSet<String>>,
    noted: Cell<bool>,
    /// While that is written what follows from an edit, which is not checked.
    follows: Cell<bool>,
    /// Conversations that were made in this transaction.
    made: RefCell<BTreeSet<Id<SmsThreadRow>>>,
}

fn same_type<A: 'static, B: 'static>(x: &A) -> Option<&B> {
    (x as &dyn Any).downcast_ref()
}
fn send_first() -> Error {
    Error::new(SEND_FIRST, "Some changes have to be sent to the server first. Try it again when there is a network.")
}
fn no_such() -> Error {
    Error::new("not_found", "There is no such entry.")
}

macro_rules! rows {
    ($type:ident, $me:ident => $rows:expr) => {
        impl Rows for $type<'_> {
            const ON_DEVICE: bool = true;
            fn user(&$me) -> Result<UserId> {
                Ok($rows.user())
            }
            fn members(&$me) -> Result<Vec<UserId>> {
                let mut all = $rows.members()?;
                all.sort_by_key(|m| (m.joined, m.user));
                Ok(all.into_iter().map(|m| m.user).collect())
            }
            fn is_member(&$me, user: UserId) -> Result<bool> {
                $rows.is_member(user)
            }
            fn get<R: Table>(&$me, key: &R::Key) -> Result<Option<R>> {
                $rows.get(key)
            }
            fn all<R: Table>(&$me, q: Query<R>) -> Result<Vec<R>> {
                $rows.all(q)
            }
            fn count<R: Table>(&$me, q: Query<R>) -> Result<u64> {
                $rows.count(q)
            }
            /// Only the server knows what was allowed at Google.
            fn may(&self, _: &AccountRow, _: Part) -> Result<()> {
                Err(needs_server())
            }
            /// One that was sent stays for some days, with this state.
            fn was_sent(&self, _: Id<DraftRow>) -> Result<bool> {
                Ok(false)
            }
        }
    };
}
rows!(Copy, self => self.0);
rows!(Edit, self => self.tx);

impl<'a> Edit<'a> {
    pub fn new(tx: &'a twodb_client::Tx<'a>) -> Result<Self> {
        let mut old = tx.note(BUSY)?;
        if tx.all_sent() && old.take().is_some() {
            tx.set_note(BUSY, None)?;
        }
        let busy = old.and_then(|b| serde_json::from_str(&b).ok()).unwrap_or_default();
        Ok(Edit { tx, busy: RefCell::new(busy), noted: Cell::new(false), follows: Cell::new(false), made: RefCell::default() })
    }
    /// At the end of the transaction.
    pub fn finish(&self) -> Result<()> {
        if !self.noted.get() {
            return Ok(());
        }
        self.tx.set_note(BUSY, Some(&serde_json::to_string(&*self.busy.borrow()).map_err(Error::internal)?))
    }
    fn note(&self, what: String) {
        if self.busy.borrow_mut().insert(what) {
            self.noted.set(true);
        }
    }
    fn is_busy(&self, what: &str) -> bool {
        self.busy.borrow().contains(what)
    }
    fn must_be_free(&self, what: &str) -> Result<()> {
        if self.is_busy(what) {
            return Err(send_first());
        }
        Ok(())
    }
    /// The ids behind this, of rows that were added here and not sent yet.
    fn added<T>(&self, start: &str) -> Vec<Id<T>> {
        self.busy.borrow().iter().filter_map(|b| b.strip_prefix(start)?.parse().ok()).collect()
    }

    /// The how manyth of the unsent rows it is.
    fn made_as(&self, id: &str) -> Option<usize> {
        let start = format!("made/{id}/");
        self.busy.borrow().iter().find_map(|b| b.strip_prefix(&*start)?.parse().ok())
    }
    fn note_new<R: Table>(&self, row: &R) {
        let id = same_type::<_, LabelRow>(row).map(|r| r.id.to_string());
        let id = id.or_else(|| same_type::<_, IdentityRow>(row).map(|r| r.id.to_string()));
        let id = id.or_else(|| same_type::<_, CalendarRow>(row).map(|r| r.id.to_string()));
        let id = id.or_else(|| same_type::<_, EventRow>(row).map(|r| r.id.to_string()));
        let id = id.or_else(|| same_type::<_, DraftRow>(row).map(|r| r.id.to_string()));
        let id = id.or_else(|| same_type::<_, RuleRow>(row).map(|r| r.id.to_string()));
        let id = id.or_else(|| same_type::<_, PreferenceRow>(row).map(|r| r.id.to_string()));
        if let Some(id) = id.filter(|id| self.made_as(id).is_none()) {
            let n = self.busy.borrow().len();
            self.note(format!("made/{id}/{n}"));
        }
    }
    /// After a sync without an answer, the same rows are sent again, as they are by then. If one of them names something that was
    /// made later, the server gets that only with the next sync, and refuses the row.
    fn names_later<R: Table>(&self, old: &R, new: &R) -> Result<()> {
        let mut pairs: Vec<(String, String)> = vec![];
        if let (Some(o), Some(n)) = (same_type::<_, LabelRow>(old), same_type::<_, LabelRow>(new)) {
            pairs.extend(n.inside.filter(|i| o.inside != Some(*i)).map(|i| (n.id.to_string(), i.to_string())));
        } else if let (Some(o), Some(n)) = (same_type::<_, EventRow>(old), same_type::<_, EventRow>(new)) {
            pairs.extend((o.calendar_id != n.calendar_id).then(|| (n.id.to_string(), n.calendar_id.to_string())));
        } else if let (Some(o), Some(n)) = (same_type::<_, DraftRow>(old), same_type::<_, DraftRow>(new)) {
            pairs.extend(n.identity_id.filter(|i| o.identity_id != Some(*i)).map(|i| (n.id.to_string(), i.to_string())));
        } else if let (Some(o), Some(n)) = (same_type::<_, PreferenceRow>(old), same_type::<_, PreferenceRow>(new)) {
            pairs.extend(n.default_calendar.filter(|c| o.default_calendar != Some(*c)).map(|c| (n.id.to_string(), c.to_string())));
        } else if let (Some(o), Some(n)) = (same_type::<_, RuleRow>(old), same_type::<_, RuleRow>(new)) {
            for a in n.actions.0.iter().filter(|a| !o.actions.0.contains(a)) {
                if let Action::Label { label } = a {
                    pairs.push((n.id.to_string(), label.to_string()));
                }
            }
        }
        let later = |(row, named): &(String, String)| self.made_as(row).zip(self.made_as(named)).is_some_and(|(r, n)| r < n);
        if pairs.iter().any(later) { Err(send_first()) } else { Ok(()) }
    }

    /// After a sync without an answer, some labels come to the server where they are now, and others where they were before. In no
    /// such mixture may a label be inside itself.
    fn no_circle(&self, l: &LabelRow) -> Result<()> {
        let (mut open, mut seen) = (Vec::from_iter(l.inside), BTreeSet::new());
        while let Some(id) = open.pop() {
            if id == l.id {
                return Err(send_first());
            }
            if seen.insert(id) {
                open.extend(self.get::<LabelRow>(&id)?.and_then(|l| l.inside));
                open.extend(self.added::<LabelRow>(&format!("was/{id}/")));
            }
        }
        Ok(())
    }

    /// After a sync without an answer, the same columns are sent again, but without those that were edited since. They come with the
    /// next one. The server must not get only a part of what belongs together: a mail that is to be sent, without its time, goes out
    /// at once. So if one of these columns is edited, all of them that wait are sent with it.
    fn keep_together<R: Table>(&self, old: &R, new: &R) -> Result<()> {
        macro_rules! together {
            ($($row:ident: $($column:ident = $other:expr),*;)*) => {
                $(if let (Some(o), Some(n)) = (same_type::<_, $row>(old), same_type::<_, $row>(new)) && ($(o.$column != n.$column)||*) {
                    let mut other = n.clone();
                    $(let part = format!("part/{}/{}/{}", stringify!($row), n.id, stringify!($column));
                    if o.$column != n.$column {
                        self.note(part);
                    } else if self.is_busy(&part) {
                        other.$column = $other(&n.$column);
                    })*
                    if other != *n {
                        // An edit is one that changes something.
                        self.tx.edit(&n.id, |r: &mut $row| *r = other)?;
                        self.tx.edit(&n.id, |r: &mut $row| *r = n.clone())?;
                    }
                })*
            };
        }
        fn text(t: &str) -> String {
            format!("{t}-")
        }
        fn number(n: &i64) -> i64 {
            n + 1
        }
        together! {
            DraftRow: state = |s: &str| String::from(if s == "draft" { "queued" } else { "draft" }), send_at = |t: &Option<i64>| Some(t.map_or(1, |t| t + 1));
            DraftRow: account_id = |_: &_| Id::new(), identity_id = |_: &_| Some(Id::new());
            EventRow: starts_at = number, ends_at = number, all_day = |a: &bool| !a, time_zone = text, repeats = |r: &Option<String>| Some(text(r.as_deref().unwrap_or_default())),
                skipped = |d: &Json<Vec<i64>>| Json(d.0.iter().copied().chain([1]).collect());
            ThreadRow: place = text, placed_for = number;
            SmsThreadRow: place = text, placed_for = number;
        }
        Ok(())
    }

    /// Remembers what this edit is about.
    fn about<R: Table>(&self, old: Option<&R>, new: &R) {
        if let Some(l) = same_type::<_, LabelRow>(new) {
            let before = old.and_then(same_type::<_, LabelRow>).and_then(|o| o.inside);
            if old.and_then(same_type::<_, LabelRow>).is_some_and(|o| o.inside != l.inside) && !self.follows.get() {
                // Deleting this one moves what is in it to where it was before, as the server hears of that first.
                self.note(format!("label/{}", l.id));
            }
            if let Some(b) = before.filter(|b| l.inside != Some(*b)) {
                self.note(format!("was/{}/{b}", l.id));
                // Deleting that label moves everything that is in it there.
                self.note(if self.follows.get() { format!("up/{}", l.id) } else { format!("label/{b}") });
            }
        } else if let Some(t) = same_type::<_, ThreadLabelRow>(new) {
            self.note(format!("labelled/{}/{}", t.label_id, t.thread_id));
        } else if let Some(m) = same_type::<_, MessageRow>(new) {
            self.note(format!("{}/{}", if m.trashed { "trashed" } else { "back" }, m.thread_id));
            if !m.trashed {
                self.note(format!("came/{}/{}", m.thread_id, m.id));
            }
        } else if let Some(r) = same_type::<_, RuleRow>(new) {
            let before = old.and_then(same_type::<_, RuleRow>);
            for a in r.actions.0.iter().filter(|a| before.is_none_or(|o| !o.actions.0.contains(a))) {
                if let Action::Label { label } = a {
                    self.note(format!("label/{label}"));
                }
            }
        } else if let Some(d) = same_type::<_, DraftRow>(new) {
            if let Some(i) = d.identity_id {
                self.note(format!("identity/{}/{i}", d.account_id));
            }
            if d.state == "queued" {
                self.note(format!("queued/{}", d.id));
            }
        } else if let Some(c) = same_type::<_, CalendarRow>(new) {
            if c.for_everybody && old.and_then(same_type::<_, CalendarRow>).is_none_or(|o| !o.for_everybody) {
                self.note(format!("everybody/{}", c.id));
            }
        } else if let Some(p) = same_type::<_, PreferenceRow>(new) {
            if let Some(c) = p.default_calendar {
                self.note(format!("calendar/{c}"));
            }
        } else if let Some(e) = same_type::<_, EventRow>(new) {
            let before = old.and_then(same_type::<_, EventRow>);
            self.note(format!("in/{}", e.calendar_id));
            match before {
                None => self.note(format!("event/{}/{}", e.calendar_id, e.id)),
                Some(o) if o.calendar_id != e.calendar_id => {
                    self.note(format!("calendar/{}", o.calendar_id));
                    self.note(format!("calendar/{}", e.calendar_id));
                }
                _ => {}
            }
            if let Some(s) = e.series_id.filter(|_| !self.follows.get()) {
                self.note(format!("days/{s}"));
            }
        } else if let Some(t) = same_type::<_, SmsThreadRow>(new) && old.is_none() {
            self.note(format!("sms_thread/{}", t.id));
            self.made.borrow_mut().insert(t.id);
        }
    }
    /// Whether the server would lose something if this waited together with older edits.
    fn can_wait<R: Table>(&self, old: &R, new: &R) -> Result<()> {
        if let (Some(o), Some(n)) = (same_type::<_, LabelRow>(old), same_type::<_, LabelRow>(new)) && o.inside != n.inside {
            self.must_be_free(&format!("up/{}", n.id))?;
            self.no_circle(n)?;
        }
        if let (Some(o), Some(n)) = (same_type::<_, EventRow>(old), same_type::<_, EventRow>(new)) {
            if o.series_id.is_some() && o.calendar_id != n.calendar_id {
                // A new day has to come to the server in the calendar of its series.
                self.must_be_free(&format!("event/{}/{}", o.calendar_id, n.id))?;
            }
            if let Some(s) = n.series_id {
                self.must_be_free(&format!("moved/{s}"))?;
            } else if (o.calendar_id, o.starts_at, o.all_day, &o.time_zone, &o.repeats) != (n.calendar_id, n.starts_at, n.all_day, &n.time_zone, &n.repeats) {
                // The server makes all changed days again. That would beat what was changed on them before or will be after.
                self.must_be_free(&format!("days/{}", n.id))?;
                if self.count(EventRow::query().filter(EventRow::SERIES_ID.eq(n.id)))? > 0 {
                    self.note(format!("moved/{}", n.id));
                }
            }
        }
        // The server may add everybody first. Only when they are known here, they can be taken off again.
        if let (Some(o), Some(n)) = (same_type::<_, CalendarRow>(old), same_type::<_, CalendarRow>(new)) && o.for_everybody && !n.for_everybody {
            self.must_be_free(&format!("everybody/{}", n.id))?;
        }
        // It came back, maybe with its conversation. Then the server brings it back by itself, which would beat this.
        if let (Some(o), Some(n)) = (same_type::<_, MessageRow>(old), same_type::<_, MessageRow>(new)) && !o.trashed && n.trashed {
            self.must_be_free(&format!("came/{}/{}", n.thread_id, n.id))?;
        }
        // The server gets the conversation first. The last mail thrown away after that would take it to the trash.
        if let (Some(o), Some(n)) = (same_type::<_, ThreadRow>(old), same_type::<_, ThreadRow>(new)) && o.place == "spam" && ![&*o.place, "trash"].contains(&&*n.place) {
            self.must_be_free(&format!("trashed/{}", n.id))?;
        }
        // The same the other way: the first mail that comes back brings the conversation back.
        if let (Some(o), Some(n)) = (same_type::<_, ThreadRow>(old), same_type::<_, ThreadRow>(new)) && o.place != "trash" && n.place == "trash" {
            self.must_be_free(&format!("back/{}", n.id))?;
        }
        // If the server has it, it may be sending it right now.
        match same_type::<_, DraftRow>(old) {
            Some(d) if d.state == "queued" && !self.is_busy(&format!("queued/{}", d.id)) => Err(needs_server()),
            _ => Ok(()),
        }
    }
    /// The same before a row is deleted.
    fn can_go<R: Table>(&self, row: &R) -> Result<()> {
        if let Some(l) = same_type::<_, LabelRow>(row) {
            self.must_be_free(&format!("label/{}", l.id))
        } else if let Some(i) = same_type::<_, IdentityRow>(row) {
            self.must_be_free(&format!("identity/{}/{}", i.account_id, i.id))
        } else if let Some(c) = same_type::<_, CalendarRow>(row) {
            self.must_be_free(&format!("calendar/{}", c.id))
        } else if let Some(s) = same_type::<_, SmsRow>(row) {
            if self.last_known(s)? { Err(send_first()) } else { Ok(()) }
        } else if let Some(m) = same_type::<_, CalendarMemberRow>(row) {
            if m.user_id == self.tx.user() { self.must_be_free(&format!("in/{}", m.calendar_id)) } else { Ok(()) }
        } else if let Some(d) = same_type::<_, DraftRow>(row) && d.state == "queued" && !self.is_busy(&format!("queued/{}", d.id)) {
            Err(needs_server())
        } else {
            Ok(())
        }
    }
    fn follow<R: Table>(&self, old: Option<&R>, new: Option<&R>) -> Result<()> {
        self.follows.set(true);
        let done = R::follow(self, old, new);
        self.follows.set(false);
        done
    }
    /// Mails that came back from the trash have to reach the server together with the place of their conversation, or after it. By
    /// themselves, they would bring it back to the inbox. After a sync that failed, only what is changed again goes with the next
    /// one; so they are changed again.
    fn after_place(&self, id: Id<ThreadRow>) -> Result<()> {
        for m in self.added::<MessageRow>(&format!("came/{id}/")) {
            if self.get::<MessageRow>(&m)?.is_some_and(|m| !m.trashed) {
                self.tx.edit(&m, |m: &mut MessageRow| m.trashed = true)?;
                self.tx.edit(&m, |m: &mut MessageRow| m.trashed = false)?;
            }
        }
        Ok(())
    }
    /// Before the first message in an empty conversation. When the server hears that the ones before were deleted, it deletes the
    /// conversation too, and it clears empty ones away after a while. Then it would refuse the new message. So it gets the
    /// conversation again.
    fn renew(&self, id: &Id<SmsThreadRow>) -> Result<()> {
        if self.made.borrow().contains(id) || self.count(SmsRow::query().filter(SmsRow::THREAD_ID.eq(*id)))? > 0 {
            return Ok(());
        }
        let Some(mut t) = self.get::<SmsThreadRow>(id)? else { return Ok(()) };
        (t.snippet, t.last_at, t.last_in_at) = (String::new(), 0, 0);
        self.tx.delete::<SmsThreadRow>(id)?;
        self.tx.insert(&t)
    }
    /// The server hears of what was deleted before it gets new messages. If it knows no others in this conversation, it deletes
    /// that too, and refuses the new ones.
    fn last_known(&self, s: &SmsRow) -> Result<bool> {
        let start = format!("sms/{}/", s.thread_id);
        if self.is_busy(&format!("{start}{}", s.id)) {
            return Ok(false);
        }
        let mut new = 0;
        for id in self.added::<SmsRow>(&start) {
            new += u64::from(self.get::<SmsRow>(&id)?.is_some());
        }
        Ok(new > 0 && self.count(SmsRow::query().filter(SmsRow::THREAD_ID.eq(s.thread_id)))? == new + 1)
    }
}

impl Changes for Edit<'_> {
    fn insert<R: Table>(&self, row: &R) -> Result<()> {
        if let Some(s) = same_type::<_, SmsRow>(row) {
            self.note(format!("sms/{}/{}", s.thread_id, s.id));
            self.renew(&s.thread_id)?;
        }
        self.tx.insert(row)?;
        self.note_new(row);
        self.about(None, row);
        if self.follows.get() {
            return Ok(());
        }
        R::check(self, None, Some(row))?;
        self.follow(None, Some(row))
    }
    fn edit<R: Table>(&self, key: &R::Key, f: impl FnOnce(&mut R)) -> Result<R> {
        let old = self.get::<R>(key)?.ok_or_else(no_such)?;
        let mut new = old.clone();
        f(&mut new);
        if old.values() == new.values() {
            return Ok(new);
        }
        self.names_later(&old, &new)?;
        if !self.follows.get() {
            self.can_wait(&old, &new)?;
        }
        self.tx.edit(key, |r: &mut R| *r = new.clone())?;
        self.keep_together(&old, &new)?;
        self.about(Some(&old), &new);
        if let (Some(o), Some(n)) = (same_type::<_, ThreadRow>(&old), same_type::<_, ThreadRow>(&new)) && o.place != n.place {
            self.after_place(n.id)?;
        }
        if self.follows.get() {
            return Ok(new);
        }
        R::check(self, Some(&old), Some(&new))?;
        self.follow(Some(&old), Some(&new))?;
        self.get(key)?.ok_or_else(no_such)
    }
    fn delete<R: Table>(&self, key: &R::Key) -> Result<()> {
        let old = self.get::<R>(key)?.ok_or_else(no_such)?;
        if self.follows.get() {
            // An empty conversation. The server may know more messages, also if it was made here: another device makes the same
            // one, with the same id. Deleting it would take those too. If there are none, the server deletes it.
            if let Some(t) = same_type::<_, SmsThreadRow>(&old) {
                let is_new = self.is_busy(&format!("sms_thread/{}", t.id));
                let empty = |t: &mut SmsThreadRow| {
                    t.seen_at = t.seen_at.max(t.last_in_at);
                    if is_new {
                        (t.snippet, t.last_at, t.last_in_at) = (String::new(), 0, 0);
                    }
                };
                return self.tx.edit(&t.id, empty).map(drop);
            }
            return self.tx.delete::<R>(key);
        }
        R::check(self, Some(&old), None)?;
        self.can_go(&old)?;
        self.tx.delete::<R>(key)?;
        self.follow(Some(&old), None)
    }
    fn also(&self, what: Also) -> Result<()> {
        match what {
            // Those that the server has go there. It would refuse new ones.
            Also::Clear { what: "label", id } => {
                for thread in self.added::<ThreadRow>(&format!("labelled/{id}/")) {
                    let key = (thread, id.parse().map_err(Error::internal)?);
                    if self.get::<ThreadLabelRow>(&key)?.is_some() {
                        self.tx.delete::<ThreadLabelRow>(&key)?;
                    }
                }
                Ok(())
            }
            Also::CalendarGone(id) => {
                for e in self.added::<EventRow>(&format!("event/{id}/")) {
                    if self.get::<EventRow>(&e)?.is_some_and(|e| e.calendar_id == id) {
                        self.tx.delete::<EventRow>(&e)?;
                    }
                }
                Ok(())
            }
            Also::AccountChanged { old, new } if (old.calendars, old.contacts) != (new.calendars, new.contacts) => Err(needs_server()),
            Also::TellGuests { old, new } if !new.guests.0.is_empty() || old.is_some_and(|o| !o.guests.0.is_empty()) => Err(needs_server()),
            Also::CallOff(e) if e.organizer.0.is_some() || !e.guests.0.is_empty() => Err(needs_server()),
            _ => Ok(()),
        }
    }
}
