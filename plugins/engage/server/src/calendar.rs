//! Calendars. Only what the web app needs to run without them; step 2 does the rest.
use crate::{Cx, Engage, not_found, not_yet};
use engage_api::*;
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Engage>) {
    r.method(async |_: Cx, _: SaveCalendar| Err(not_yet()));
    r.method(async |_: Cx, _: AddCalendarLink| Err(not_yet()));
    r.method(async |_: Cx, _: DeleteCalendar| Err(not_yet()));
    r.method(async |_: Cx, _: ShareCalendar| Err(not_yet()));
    r.method(async |_: Cx, _: ViewCalendar| Err(not_yet()));
    r.method(async |_: Cx, _: ListEvents| Ok(vec![]));
    r.method(async |_: Cx, _: GetEvent| Err(not_found()));
    r.method(async |_: Cx, _: SaveEvent| Err(not_yet()));
    r.method(async |_: Cx, _: DeleteEvent| Err(not_yet()));
    r.method(async |_: Cx, _: AnswerInvite| Err(not_yet()));
    r.job(async |_: Cx, _: PushEvent| Ok::<_, Error>(()));
    // Nobody can write into these before there are proper checks.
    r.check(|_, _: &Change<CalendarRow>| Err(not_yet()));
    r.check(|_, _: &Change<CalendarMemberRow>| Err(not_yet()));
    r.check(|_, _: &Change<EventRow>| Err(not_yet()));
}
/// For `engage.start`.
pub fn all(tx: &Tx<Engage>) -> Result<(Vec<CalendarRow>, Vec<CalendarMemberRow>)> {
    let user = tx.user()?;
    Ok((tx.all(CalendarRow::query())?, tx.all(CalendarMemberRow::query().filter(CalendarMemberRow::USER_ID.eq(user)))?))
}
pub fn search(_: &Tx<Engage>, _: &str, _: u32) -> Result<Vec<EventRow>> {
    Ok(vec![])
}
