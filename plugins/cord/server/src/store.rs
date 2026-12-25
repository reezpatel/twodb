//! The tables of the server, as the rules in `cord-core` want to see them.
use crate::{Cord, Tx, follow::everybody, tables::{GoneRow, MentionRow}};
use cord_api::*;
use cord_core::store::{Changes, Rows, Table};
use twodb_sdk::{Query, prelude::*};

pub struct Store<'a, 'b>(pub &'a Tx<'b>);

impl Rows for Store<'_, '_> {
    fn user(&self) -> Result<UserId> {
        self.0.user()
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
    fn is_gone(&self, chat: Id<ChatRow>) -> Result<bool> {
        Ok(self.0.get::<GoneRow>(&chat)?.is_some())
    }
    fn is_mentioned(&self, chat: Id<ChatRow>, above: i64) -> Result<bool> {
        let me = self.0.user()?;
        let q = MentionRow::query().filter(MentionRow::CHAT_ID.eq(chat)).filter(MentionRow::NUMBER.gt(above));
        Ok(self.0.first(q.filter(MentionRow::USER_ID.is_in([me, everybody()])).filter(MentionRow::SENDER_ID.ne(me)))?.is_some())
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
}

/// What a user may change, by a method or in an app that was offline.
pub fn register(r: &mut Registrar<Cord>) {
    macro_rules! check {
        ($($row:ty)*) => {
            $(r.check(|tx, c: &Change<$row>| <$row>::check(&Store(tx), c.old.as_ref(), c.new.as_ref()));)*
        };
    }
    check! { PersonRow ChatRow MemberRow MessageRow ReactionRow AttachmentRow PinRow ReceiptRow MyChatRow MyThreadRow StarRow PreferenceRow CallRow }
}
