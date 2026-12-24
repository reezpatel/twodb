//! The copy on the device, as the rules in `tacktick-core` want to see it.
use std::{any::Any, cell::{Cell, RefCell}, collections::BTreeSet};
use tacktick_api::*;
use tacktick_core::{now, store::{Changes, Member, Rows, Table}};
use twodb_contract::{Query, Row, Value, prelude::*};

/// The note with the ids that unsent edits are about.
const BUSY: &str = "tacktick.busy";
/// Everything has to be sent first, then it can be tried again. The methods do that by themselves.
pub(crate) const SEND_FIRST: &str = "tacktick.send_first";

pub(crate) struct Copy<'a>(pub &'a twodb_client::Rows<'a>);

/// A transaction. What the user may not do is refused here already, as the server would do later.
pub(crate) struct Edit<'a> {
    tx: &'a twodb_client::Tx<'a>,
    /// What cannot go before the server has the edits. It gets everything that was deleted first, and then takes it off
    /// tickets, which would overwrite an edit made before.
    busy: RefCell<BTreeSet<String>>,
    noted: Cell<bool>,
}

fn same_type<A: 'static, B: 'static>(x: &A) -> Option<&B> {
    (x as &dyn Any).downcast_ref()
}
fn send_first() -> Error {
    Error::new(SEND_FIRST, "Some changes have to be sent to the server first. Try it again when there is a network.")
}

macro_rules! rows {
    ($type:ident, $me:ident => $rows:expr) => {
        impl Rows for $type<'_> {
            const ON_DEVICE: bool = true;
            fn user(&$me) -> Result<UserId> {
                Ok($rows.user())
            }
            fn automatic(&self) -> bool {
                false
            }
            fn members(&$me) -> Result<Vec<Member>> {
                Ok($rows.members()?.into_iter().map(|m| Member { user: m.user, name: m.name }).collect())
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
            fn spaces_of<R: Table>(&$me, key: &R::Key) -> Result<Vec<SpaceId>> {
                $rows.spaces_of::<R>(key)
            }
            /// The table with all of them stays on the server. Here, the activity of the last 90 days knows it.
            fn old_name(&$me, name: &str) -> Result<Option<Id<TicketRow>>> {
                let moved = $rows.all(ActivityRow::query().filter(ActivityRow::ACTION.eq("moved".to_string())).order(ActivityRow::AT.desc()))?;
                let had = |a: &ActivityRow| a.changes.0.iter().any(|c| c.field == "name" && c.old.as_deref() == Some(name));
                Ok(moved.into_iter().find(had).map(|a| a.ticket_id))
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
        Ok(Edit { tx, busy: RefCell::new(busy), noted: Cell::new(false) })
    }
    /// At the end of the transaction.
    pub fn finish(&self) -> Result<()> {
        if !self.noted.get() {
            return Ok(());
        }
        self.tx.set_note(BUSY, Some(&serde_json::to_string(&*self.busy.borrow()).map_err(Error::internal)?))
    }
    fn note(&self, id: impl ToString) {
        if self.busy.borrow_mut().insert(id.to_string()) {
            self.noted.set(true);
        }
    }
    fn must_be_free(&self, id: impl ToString) -> Result<()> {
        if self.busy.borrow().contains(&id.to_string()) { Err(send_first()) } else { Ok(()) }
    }

    /// What was deleted on this device takes effect on the server first, and there it is taken off tickets. That would beat an
    /// edit which puts something else in its place.
    fn not_after_deleting<R: Table>(&self, old: &R, new: &R) -> Result<()> {
        if self.tx.all_sent() {
            return Ok(());
        }
        let mut gone = false;
        if let (Some(old), Some(new)) = (same_type::<_, TicketRow>(old), same_type::<_, TicketRow>(new)) {
            if let (Some(a), Some(b)) = (old.type_id, new.type_id) && a != b {
                gone |= self.get::<TicketTypeRow>(&(old.board_id, a))?.is_none();
            }
            if let (Some(a), Some(b)) = (old.parent_id, new.parent_id) && a != b {
                gone |= self.get::<TicketRow>(&a)?.is_none();
            }
        } else if let (Some(old), Some(new)) = (same_type::<_, TicketFieldRow>(old), same_type::<_, TicketFieldRow>(new)) {
            if let (Some(FieldValue::Choice { option }), Some(_)) = (&old.value.0, &new.value.0) {
                gone |= self.all(FieldOptionRow::query().filter(FieldOptionRow::ID.eq(*option)))?.is_empty();
            }
        } else if let (Some(old), Some(new)) = (same_type::<_, PreferenceRow>(old), same_type::<_, PreferenceRow>(new))
            && let (Some(a), Some(b)) = (old.default_board, new.default_board)
            && a != b
        {
            gone |= self.get::<BoardRow>(&a)?.is_none();
        }
        if gone { Err(send_first()) } else { Ok(()) }
    }

    /// The board a row is on, by the first column of its id.
    fn board_of<R: Table>(&self, row: &R) -> Result<Option<Id<BoardRow>>> {
        if let Some(t) = same_type::<_, TicketRow>(row) {
            return Ok(Some(t.board_id));
        }
        let Some(Value::Text(first)) = twodb_contract::Key::values(&row.key()).into_iter().next() else { return Ok(None) };
        match R::info().id_columns().next() {
            Some("board_id") => first.parse().map(Some).map_err(Error::internal),
            Some("ticket_id") => Ok(self.get::<TicketRow>(&first.parse().map_err(Error::internal)?)?.map(|t| t.board_id)),
            _ => Ok(None),
        }
    }
    /// Remembers what this edit is about.
    fn about<R: Table>(&self, old: Option<&R>, new: Option<&R>) -> Result<()> {
        let Some(row) = new.or(old) else { return Ok(()) };
        if let Some(b) = self.board_of(row)? {
            self.note(b);
        }
        if let Some(t) = same_type::<_, TicketRow>(row) {
            if let Some(old) = old.and_then(same_type::<_, TicketRow>) {
                let ids = |t: &TicketRow| [Some(t.status_id.to_string()), t.type_id.map(|x| x.to_string()), t.parent_id.map(|p| p.to_string())];
                for (a, b) in ids(old).into_iter().zip(ids(t)).filter(|(a, b)| a != b) {
                    [a, b].into_iter().flatten().for_each(|id| self.note(id));
                }
            }
        } else if let Some(p) = same_type::<_, PreferenceRow>(row) {
            let before = old.and_then(same_type::<_, PreferenceRow>).and_then(|p| p.default_board);
            if before != p.default_board {
                [before, p.default_board].into_iter().flatten().for_each(|id| self.note(id));
            }
        } else if same_type::<_, TicketFieldRow>(row).is_some() {
            for v in [old, new].into_iter().flatten().filter_map(same_type::<_, TicketFieldRow>) {
                if let Some(FieldValue::Choice { option }) = &v.value.0 {
                    self.note(option);
                }
            }
        } else if let (Some(s), None) = (same_type::<_, StatusRow>(row), old) {
            self.note(format!("status/{}", s.board_id));
        } else if let (Some(a), Some(b)) = (old.and_then(same_type::<_, BoardRow>), new.and_then(same_type::<_, BoardRow>)) && a.archived && !b.archived {
            self.note(format!("opened/{}", b.id));
        }
        Ok(())
    }

    /// Before a row is deleted. The server would do some of it later, but then it would have to refuse what is left over.
    fn leave<R: Table>(&self, row: &R) -> Result<()> {
        if let Some(b) = same_type::<_, BoardRow>(row) {
            self.must_be_free(b.id)?;
        } else if let Some(s) = same_type::<_, StatusRow>(row) {
            self.must_be_free(s.id)?;
            // It may be the last one that the server knows.
            self.must_be_free(format!("status/{}", s.board_id))?;
        } else if let Some(t) = same_type::<_, TicketTypeRow>(row) {
            self.must_be_free(t.id)?;
        } else if let Some(o) = same_type::<_, FieldOptionRow>(row) {
            self.must_be_free(o.id)?;
        } else if let Some(l) = same_type::<_, LabelRow>(row) {
            for l in self.all(TicketLabelRow::query().filter(TicketLabelRow::LABEL_ID.eq(l.id)))? {
                self.tx.delete::<TicketLabelRow>(&l.key())?;
            }
        } else if let Some(f) = same_type::<_, FieldRow>(row) {
            for v in self.all(TicketFieldRow::query().filter(TicketFieldRow::FIELD_ID.eq(f.id)))? {
                self.tx.delete::<TicketFieldRow>(&v.key())?;
            }
            for o in self.all(FieldOptionRow::query().filter(FieldOptionRow::BOARD_ID.eq(f.board_id)).filter(FieldOptionRow::FIELD_ID.eq(f.id)))? {
                self.tx.delete::<FieldOptionRow>(&o.key())?;
            }
        } else if let Some(t) = same_type::<_, TicketRow>(row) {
            // Without a number, the server does not know it, so nothing there can overwrite an edit.
            let is_new = t.number.is_none();
            if !is_new {
                self.must_be_free(t.id)?;
            }
            for below in self.all(TicketRow::query().filter(TicketRow::PARENT_ID.eq(t.id)))? {
                if is_new || below.number.is_none() {
                    self.tx.edit(&below.id, |b: &mut TicketRow| b.parent_id = None)?;
                }
            }
            for l in self.all(TicketLinkRow::query().filter(TicketLinkRow::OTHER_ID.eq(t.id)))? {
                self.tx.delete::<TicketLinkRow>(&l.key())?;
            }
        }
        Ok(())
    }
}

impl Changes for Edit<'_> {
    fn insert<R: Table>(&self, row: &R) -> Result<()> {
        self.tx.insert(row)?;
        R::check(self, None, Some(row))?;
        self.about(None, Some(row))
    }
    fn edit<R: Table>(&self, key: &R::Key, f: impl FnOnce(&mut R)) -> Result<R> {
        let old = self.get::<R>(key)?.ok_or_else(|| Error::new("not_found", "There is no such entry."))?;
        let mut new = old.clone();
        f(&mut new);
        if let (Some(old), Some(new)) = (same_type::<_, TicketRow>(&old), (&mut new as &mut dyn Any).downcast_mut::<TicketRow>()) {
            // Its place in the list is no change of the ticket.
            if *new != (TicketRow { place: new.place.clone(), ..old.clone() }) {
                new.edited_at = now();
            }
        }
        // The server gets boards before tickets, so it would refuse what was changed on this one before.
        if let (Some(old), Some(new)) = (same_type::<_, BoardRow>(&old), same_type::<_, BoardRow>(&new)) && new.archived && !old.archived {
            self.must_be_free(new.id)?;
        }
        if old.values() == new.values() {
            return Ok(new);
        }
        self.not_after_deleting(&old, &new)?;
        self.tx.edit(key, |r: &mut R| *r = new.clone())?;
        R::check(self, Some(&old), Some(&new))?;
        self.about(Some(&old), Some(&new))?;
        Ok(new)
    }
    fn delete<R: Table>(&self, key: &R::Key) -> Result<()> {
        let old = self.get::<R>(key)?.ok_or_else(|| Error::new("not_found", "There is no such entry."))?;
        R::check(self, Some(&old), None)?;
        // On the server, the board may still be archived.
        if let Some(b) = self.board_of(&old)? {
            self.must_be_free(format!("opened/{b}"))?;
        }
        self.leave(&old)?;
        // An option that is taken off a ticket is as busy as one that is put on it.
        if same_type::<_, TicketFieldRow>(&old).is_some() {
            self.about(Some(&old), None)?;
        }
        self.tx.delete::<R>(key)
    }
    fn set_spaces<R: Table>(&self, key: &R::Key, spaces: &[SpaceId]) -> Result<()> {
        self.tx.set_spaces::<R>(key, spaces)?;
        let row = self.get::<R>(key)?;
        R::check(self, row.as_ref(), row.as_ref())
    }
}
