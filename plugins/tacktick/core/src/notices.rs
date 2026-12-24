//! What a user should know, and their settings.
use crate::{info::Closed, page, preference_id, read_token, store::{Changes, Rows, save}, token};
use tacktick_api::*;
use twodb_contract::{Filter, prelude::*};

pub fn list(s: &impl Rows, r: ListNotices) -> Result<NoticePage> {
    let after = r.after.as_deref().map(read_token::<NoticeRow>).transpose()?;
    let most = page(r.count);
    let mut q = NoticeRow::query().order(NoticeRow::AT.desc()).order(NoticeRow::ID.desc());
    if r.unseen_only {
        q = q.filter(NoticeRow::SEEN.eq(false));
    }
    if let Some((at, id)) = after {
        q = q.filter(NoticeRow::AT.lt(at).or(NoticeRow::AT.eq(at).and(NoticeRow::ID.lt(id))));
    }
    let mut notices = s.all(q.limit(most + 1))?;
    let more = notices.len() > most as usize;
    notices.truncate(most as usize);
    Ok(NoticePage { next: notices.last().filter(|_| more).map(|n| token(n.at, n.id)), notices })
}
pub fn seen(s: &impl Changes, r: SeenNotices) -> Result<()> {
    let mut q = NoticeRow::query().filter(NoticeRow::SEEN.eq(false));
    if !r.ids.is_empty() {
        q = q.filter(NoticeRow::ID.is_in(r.ids));
    }
    s.all(q)?.iter().try_for_each(|n| s.edit(&n.id, |n: &mut NoticeRow| n.seen = true).map(drop))
}
pub fn save_preference(s: &impl Changes, r: SavePreference) -> Result<()> {
    let user = s.user()?;
    // The caller does not have to know the id.
    let new = PreferenceRow { id: preference_id(user), owner_id: user, ..r.preference };
    save(s, new)
}

pub fn notice_id(to: UserId, kind: &str, about: &str) -> Id<NoticeRow> {
    Id::derived("tacktick.notice", &format!("{to}/{kind}/{about}"))
}
/// Who is told that something is due.
pub(crate) fn theirs(user: UserId) -> Filter<TicketRow> {
    TicketRow::ASSIGNEE_ID.eq(user).or(TicketRow::ASSIGNEE_ID.is_null().and(TicketRow::CREATED_BY.eq(user)))
}
/// What is due on this day: open tickets of this user, and those they made for nobody. `None` if nothing is due.
pub fn due(s: &impl Rows, user: UserId, today: &str) -> Result<Option<String>> {
    let q = TicketRow::query().filter(TicketRow::DUE_ON.le(today.to_string())).filter(Closed::of(s)?.filter(false)).filter(TicketRow::ARCHIVED.eq(false)).filter(theirs(user));
    let boards = s.all(BoardRow::query().all_spaces().filter(BoardRow::ARCHIVED.eq(false)))?;
    let all: Vec<_> = s.all(q.order(TicketRow::DUE_ON.desc()).order(TicketRow::DUE_TIME.asc()))?.into_iter().filter(|t| boards.iter().any(|b| b.id == t.board_id)).collect();
    let now = all.iter().filter(|t| t.due_on.as_deref() == Some(today)).count();
    let counts = match (now, all.len() - now) {
        (0, 0) => return Ok(None),
        (n, 0) => format!("{n} due today"),
        (0, late) => format!("{late} overdue"),
        (n, late) => format!("{n} due today, {late} overdue"),
    };
    let titles: Vec<_> = all.iter().take(3).map(|t| t.title.chars().take(60).collect::<String>()).collect();
    Ok(Some(format!("{counts}: {}{}", titles.join(", "), if all.len() > 3 { ", …" } else { "" })))
}
