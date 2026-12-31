//! The tables of the server, as the rules in `engage-core` want to see them.
use crate::{Engage, accounts, calendar, contacts, events, invites, outbox, receive, send, upkeep::clear_job};
use engage_api::*;
use engage_core::provider::google::Scope;
use engage_core::rules::store::{Also, Changes, Part, Rows, Table};
use twodb_sdk::{Query, prelude::*};

pub struct Store<'a, 'b>(pub &'a Tx<'b, Engage>);

impl Rows for Store<'_, '_> {
    const ON_DEVICE: bool = false;
    fn user(&self) -> Result<UserId> {
        self.0.user()
    }
    fn members(&self) -> Result<Vec<UserId>> {
        Ok(self.0.members()?.into_iter().map(|m| m.user).collect())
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
    fn may(&self, account: &AccountRow, part: Part) -> Result<()> {
        accounts::may(self.0, account, if part == Part::Calendars { Scope::Calendars } else { Scope::Contacts })
    }
    fn was_sent(&self, draft: Id<DraftRow>) -> Result<bool> {
        Ok(send::row(self.0, draft)?.is_some())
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
    fn also(&self, what: Also) -> Result<()> {
        let tx = self.0;
        match what {
            Also::Bin { what, id, is_in } => receive::bin(tx, what, id, is_in),
            Also::Recount(id) => receive::count(tx, id, true),
            Also::Clear { what, id } => tx.enqueue(clear_job(what, id)),
            Also::CalendarGone(id) => calendar::forget(tx, id),
            Also::EventSaved(e) => outbox::event_saved(tx, e),
            Also::EventGone(e) => {
                outbox::event_gone(tx, e)?;
                events::forget(tx, e)
            }
            Also::EventDropped(e) => {
                events::forget(tx, e)?;
                outbox::drop_row(tx, outbox::EVENT, e.id)
            }
            Also::ContactSaved(c) => outbox::contact_saved(tx, c),
            Also::ContactGone(c) => contacts::forget(tx, c),
            Also::ContactReplaced { from, to } => outbox::take_place(tx, from, to),
            Also::SmsCame(s) => tx.emit_about(SmsReceived { sms: s.id }, s),
            Also::AccountChanged { old, new } => accounts::follow(tx, old, new),
            Also::TellGuests { old, new } => invites::tell(tx, tx.user()?, old, new),
            Also::CallOff(e) => invites::call_off(tx, tx.user()?, e),
        }
    }
}

/// What a user may change, by a method or in an app that was offline, and what follows from it.
pub fn register(r: &mut Registrar<Engage>) {
    macro_rules! check {
        ($($row:ty)*) => {
            $(r.check(|tx, c: &Change<$row>| <$row>::check(&Store(tx), c.old.as_ref(), c.new.as_ref()));)*
        };
    }
    macro_rules! follow {
        ($($row:ty)*) => {
            $(r.on_change(|tx, c: &Change<$row>| <$row>::follow(&Store(tx), c.old.as_ref(), c.new.as_ref()));)*
        };
    }
    check! {
        AccountRow IdentityRow LabelRow ThreadRow ThreadLabelRow MessageRow MessageBodyRow AttachmentRow DraftRow DraftFileRow RuleRow SenderRow PreferenceRow CalendarRow CalendarMemberRow
        EventRow ContactRow ContactValueRow ContactGroupRow ContactInGroupRow SmsLineRow SmsThreadRow SmsThreadLabelRow SmsRow SmsFileRow
    }
    follow! {
        AccountRow LabelRow ThreadRow MessageRow CalendarRow CalendarMemberRow EventRow ContactRow ContactValueRow ContactGroupRow ContactInGroupRow SmsLineRow SmsThreadRow SmsThreadLabelRow SmsRow
    }
    r.on_change(send::draft_changed);
}
