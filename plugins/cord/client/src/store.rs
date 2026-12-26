//! The copy on the device, as the rules in `cord-core` want to see it.
use cord_api::*;
use cord_core::{ALL_BY_ANYBODY, info::in_chat, store::{Changes, Rows, Table}, text::{mentions, mentions_all}};
use twodb_contract::{Query, prelude::*};

/// So many messages are looked through at once.
const SOME: u32 = 1000;

pub(crate) struct Copy<'a>(pub &'a twodb_client::Rows<'a>);
/// A transaction. What the user may not do is refused here already, as the server would do later.
pub(crate) struct Edit<'a>(pub &'a twodb_client::Tx<'a>);

/// The server has a table of who is named where. Here, the texts are read: only of what is new, which is not much.
fn is_mentioned(s: &impl Rows, chat: Id<ChatRow>, above: i64) -> Result<bool> {
    let me = s.user()?;
    // Whose `<@all>` counts here. None: that of everybody, also of somebody who has left since.
    let mut whose: Option<Option<Vec<UserId>>> = None;
    let mut from = above;
    loop {
        let q = MessageRow::query().filter(MessageRow::CHAT_ID.eq(chat)).filter(MessageRow::NUMBER.gt(from)).order(MessageRow::NUMBER.asc()).limit(SOME);
        let some = s.all(q.filter(in_chat()).filter(MessageRow::SENDER_ID.ne(me)).filter(MessageRow::DELETED_AT.is_null()).filter(MessageRow::FORWARDED.eq(false)))?;
        for m in &some {
            if mentions(&m.text).contains(&me) {
                return Ok(true);
            }
            if mentions_all(&m.text) {
                let whose = match &whose {
                    Some(whose) => whose,
                    None => {
                        let members = s.all(MemberRow::query().filter(MemberRow::CHAT_ID.eq(chat)))?;
                        let everybody = members.len() <= ALL_BY_ANYBODY && s.get::<ChatRow>(&chat)?.is_some_and(|c| c.kind == "group");
                        let admins = || members.iter().filter(|m| m.admin).map(|m| m.user_id).collect();
                        whose.insert(if everybody { None } else { Some(admins()) })
                    }
                };
                if whose.as_ref().is_none_or(|w| w.contains(&m.sender_id)) {
                    return Ok(true);
                }
            }
        }
        match some.last().and_then(|m| m.number).filter(|_| some.len() == SOME as usize) {
            Some(number) => from = number,
            None => return Ok(false),
        }
    }
}

macro_rules! rows {
    ($type:ident) => {
        impl Rows for $type<'_> {
            fn user(&self) -> Result<UserId> {
                Ok(self.0.user())
            }
            fn on_device(&self) -> bool {
                true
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
            /// Only the server knows. It then refuses the group.
            fn is_gone(&self, _: Id<ChatRow>) -> Result<bool> {
                Ok(false)
            }
            fn is_mentioned(&self, chat: Id<ChatRow>, above: i64) -> Result<bool> {
                is_mentioned(self, chat, above)
            }
        }
    };
}
rows!(Copy);
rows!(Edit);

fn no_entry() -> Error {
    Error::new("not_found", "There is no such entry.")
}
impl Changes for Edit<'_> {
    fn insert<R: Table>(&self, row: &R) -> Result<()> {
        self.0.insert(row)?;
        R::check(self, None, Some(row))
    }
    fn edit<R: Table>(&self, key: &R::Key, f: impl FnOnce(&mut R)) -> Result<R> {
        let old = self.get::<R>(key)?.ok_or_else(no_entry)?;
        let new = self.0.edit(key, f)?;
        if old.values() != new.values() {
            R::check(self, Some(&old), Some(&new))?;
        }
        Ok(new)
    }
    fn delete<R: Table>(&self, key: &R::Key) -> Result<()> {
        let old = self.get::<R>(key)?.ok_or_else(no_entry)?;
        R::check(self, Some(&old), None)?;
        self.0.delete::<R>(key)
    }
}
