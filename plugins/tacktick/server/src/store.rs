//! The tables of the server, as the rules in `tacktick-core` want to see them.
use crate::{Tacktick, Tx, activity::is_automatic, tables::OldNameRow};
use tacktick_api::*;
use tacktick_core::store::{Changes, Member, Rows, Table};
use twodb_sdk::{Query, prelude::*};

pub struct Store<'a, 'b>(pub &'a Tx<'b>);

impl Rows for Store<'_, '_> {
    const ON_DEVICE: bool = false;
    fn user(&self) -> Result<UserId> {
        self.0.user()
    }
    fn automatic(&self) -> bool {
        is_automatic(self.0.caller())
    }
    fn members(&self) -> Result<Vec<Member>> {
        Ok(self.0.members()?.into_iter().map(|m| Member { user: m.user, name: m.name }).collect())
    }
    fn is_member(&self, user: UserId) -> Result<bool> {
        self.0.is_member(user)
    }
    fn get<R: Table>(&self, key: &R::Key) -> Result<Option<R>> {
        self.0.get(key)
    }
    fn all<R: Table>(&self, q: Query<R>) -> Result<Vec<R>> {
        self.0.all(q)
    }
    fn count<R: Table>(&self, q: Query<R>) -> Result<u64> {
        self.0.count(q)
    }
    fn spaces_of<R: Table>(&self, key: &R::Key) -> Result<Vec<SpaceId>> {
        self.0.spaces_of::<R>(key)
    }
    fn old_name(&self, name: &str) -> Result<Option<Id<TicketRow>>> {
        Ok(self.0.get::<OldNameRow>(&old_name(name))?.map(|o| o.ticket_id))
    }
}
impl Changes for Store<'_, '_> {
    fn insert<R: Table>(&self, row: &R) -> Result<()> {
        self.0.insert(row)
    }
    fn edit<R: Table>(&self, key: &R::Key, f: impl FnOnce(&mut R)) -> Result<R> {
        self.0.edit(key, f)
    }
    fn delete<R: Table>(&self, key: &R::Key) -> Result<()> {
        self.0.delete::<R>(key)
    }
    fn set_spaces<R: Table>(&self, key: &R::Key, spaces: &[SpaceId]) -> Result<()> {
        self.0.set_spaces::<R>(key, spaces)
    }
}

/// What a user may change, by a method or in an app that was offline.
pub fn register(r: &mut Registrar<Tacktick>) {
    macro_rules! check {
        ($($row:ty)*) => {
            $(r.check(|tx, c: &Change<$row>| <$row>::check(&Store(tx), c.old.as_ref(), c.new.as_ref()));)*
        };
    }
    check! {
        BoardRow StatusRow LabelRow TicketTypeRow FieldRow FieldOptionRow TicketRow TicketLabelRow TicketFieldRow TicketLinkRow ChecklistItemRow TicketFileRow TicketUrlRow
        TicketWatcherRow CommentRow ActivityRow HabitRow HabitCheckRow NoticeRow PreferenceRow
    }
}

fn old_name(name: &str) -> Id<OldNameRow> {
    Id::derived("tacktick.old_name", name)
}
pub fn remember_name(tx: &Tx, name: &str, ticket: Id<TicketRow>) -> Result<()> {
    let row = OldNameRow { id: old_name(name), ticket_id: ticket };
    if tx.get::<OldNameRow>(&row.id)?.is_some() { tx.edit(&row.id.clone(), |o: &mut OldNameRow| *o = row).map(drop) } else { tx.insert(&row) }
}
