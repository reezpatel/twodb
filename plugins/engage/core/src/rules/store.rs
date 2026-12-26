//! Where rows come from: the database of the server, or the copy on a device. So both give the same answers.
use engage_api::*;
use twodb_contract::{Id, Query, Result, Row, Synced, UserId};

/// A table of the contract, with its rules.
pub trait Table: Synced<Contract = Contract> {
    /// Whether the user may make this change. A new row has no `old`, a deleted one no `new`. New and changed rows are in the
    /// table already, a deleted one still is. If both are the same, only the spaces change, or the user wants to send a file.
    fn check(s: &impl Rows, old: Option<&Self>, new: Option<&Self>) -> Result<()>;
    /// What follows from a change that was allowed. `s` has all rows, and what is written there is not checked and has no
    /// further consequences.
    fn follow(s: &impl Changes, old: Option<&Self>, new: Option<&Self>) -> Result<()> {
        let _ = (s, old, new);
        Ok(())
    }
}

/// What can be switched on for an account.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Part {
    Calendars,
    Contacts,
}

/// What the user may see. All of it belongs to the same moment. `all` and `count` look only into the selected spaces, `get` into
/// all.
pub trait Rows {
    /// Then some things still wait for the server: what follows from the mails of a conversation, waking a snoozed one, and
    /// sending. The server gets everything that was deleted here before all other edits, and what follows from it there beats
    /// older edits. So a device sometimes changes a row where the server deletes one.
    const ON_DEVICE: bool;
    fn user(&self) -> Result<UserId>;
    /// The ids of all, those who joined first at the top.
    fn members(&self) -> Result<Vec<UserId>>;
    fn is_member(&self, user: UserId) -> Result<bool>;
    fn get<R: Table>(&self, key: &R::Key) -> Result<Option<R>>;
    fn all<R: Table>(&self, q: Query<R>) -> Result<Vec<R>>;
    fn first<R: Table>(&self, q: Query<R>) -> Result<Option<R>> {
        Ok(self.all(q.limit(1))?.pop())
    }
    fn count<R: Table>(&self, q: Query<R>) -> Result<u64>;
    /// Whether this part of an account can be switched on.
    fn may(&self, account: &AccountRow, part: Part) -> Result<()>;
    /// Whether there was a draft with this id that is gone now, because it was sent.
    fn was_sent(&self, draft: Id<DraftRow>) -> Result<bool>;
}

/// What only the server has to do after a change: talk to providers, clear up later, tell others.
#[derive(Debug, Clone, Copy)]
pub enum Also<'a> {
    /// Something is in trash or spam from now on, or a message is being sent. Or it is not any more.
    Bin { what: &'static str, id: &'a str, is_in: bool },
    /// Work out again what follows from the mails of a conversation.
    Recount(Id<ThreadRow>),
    /// A job deletes what belonged to it.
    Clear { what: &'static str, id: &'a str },
    /// Nobody sees this calendar any more.
    CalendarGone(Id<CalendarRow>),
    EventSaved(&'a EventRow),
    /// Deleted, or moved to another calendar.
    EventGone(&'a EventRow),
    /// Deleted, but the provider hears of it with its series.
    EventDropped(&'a EventRow),
    ContactSaved(&'a ContactRow),
    ContactGone(&'a ContactRow),
    /// At its provider, one contact is another one from now on.
    ContactReplaced { from: Id<ContactRow>, to: Id<ContactRow> },
    SmsCame(&'a SmsRow),
    /// Read what was switched on, and take away what was switched off.
    AccountChanged { old: &'a AccountRow, new: &'a AccountRow },
    /// Mail to the guests of an event that was saved.
    TellGuests { old: Option<&'a EventRow>, new: &'a EventRow },
    /// Mail to the guests of an event that was deleted.
    CallOff(&'a EventRow),
}

/// An open transaction. If it ends with an error, nothing is saved.
pub trait Changes: Rows {
    /// In the selected spaces, if the table has spaces.
    fn insert<R: Table>(&self, row: &R) -> Result<()>;
    /// The row as it is afterwards. `not_found` if there is none.
    fn edit<R: Table>(&self, key: &R::Key, f: impl FnOnce(&mut R)) -> Result<R>;
    fn delete<R: Table>(&self, key: &R::Key) -> Result<()>;
    /// On a device, it is an error with [`NEEDS_SERVER`] if it cannot wait until the change is sent.
    fn also(&self, what: Also) -> Result<()>;
}
/// The code if a device cannot do it alone. Whoever calls asks the server then.
pub const NEEDS_SERVER: &str = "engage.needs_server";
pub fn needs_server() -> twodb_contract::Error {
    super::error(NEEDS_SERVER, "This needs a connection to the server.")
}

/// Adds the row, or changes the one with this id.
pub fn save<R: Table>(s: &impl Changes, row: R) -> Result<()> {
    match s.get::<R>(&Row::key(&row))? {
        Some(_) => s.edit(&row.key(), |r: &mut R| *r = row).map(drop),
        None => s.insert(&row),
    }
}
/// Deletes what the user names.
pub(crate) fn delete<R: Table>(s: &impl Changes, key: R::Key) -> Result<()> {
    s.delete::<R>(&key).map_err(super::ours)
}
