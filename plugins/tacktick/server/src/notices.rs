//! What a user should know, and their settings.
use crate::{Cx, Tacktick, Tx, activity::notice_id, follow::mark_told, local_time, now, page, preference_id, read_token, tables::ToldRow, token};
use tacktick_api::*;
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Tacktick>) {
    r.method(list);
    r.method(seen);
    r.method(save_preference);
    r.every("morning", Duration::from_secs(300), morning);
}

async fn list(cx: Cx, r: ListNotices) -> Result<NoticePage> {
    let after = r.after.as_deref().map(read_token::<NoticeRow>).transpose()?;
    let most = page(r.count);
    let mut q = NoticeRow::query().order(NoticeRow::AT.desc()).order(NoticeRow::ID.desc());
    if r.unseen_only {
        q = q.filter(NoticeRow::SEEN.eq(false));
    }
    if let Some((at, id)) = after {
        q = q.filter(NoticeRow::AT.lt(at).or(NoticeRow::AT.eq(at).and(NoticeRow::ID.lt(id))));
    }
    let mut notices = cx.db().all(q.limit(most + 1)).await?;
    let more = notices.len() > most as usize;
    notices.truncate(most as usize);
    Ok(NoticePage { next: notices.last().filter(|_| more).map(|n| token(n.at, n.id)), notices })
}
async fn seen(cx: Cx, r: SeenNotices) -> Result<()> {
    cx.db()
        .tx(move |tx| {
            let mut q = NoticeRow::query().filter(NoticeRow::SEEN.eq(false));
            if !r.ids.is_empty() {
                q = q.filter(NoticeRow::ID.is_in(r.ids));
            }
            tx.all(q)?.iter().try_for_each(|n| tx.edit(&n.id, |n: &mut NoticeRow| n.seen = true).map(drop))
        })
        .await
}
async fn save_preference(cx: Cx, r: SavePreference) -> Result<()> {
    let user = cx.user()?;
    // The caller does not have to know the id.
    let new = PreferenceRow { id: preference_id(user), owner_id: user, ..r.preference };
    cx.db()
        .tx(move |tx| match tx.get::<PreferenceRow>(&new.id)? {
            Some(_) => tx.edit(&new.id.clone(), |p: &mut PreferenceRow| *p = new).map(drop),
            None => tx.insert(&new),
        })
        .await
}

/// Tells everybody once a day what is due, when their time has come.
async fn morning(cx: Cx) -> Result<()> {
    cx.db()
        .unfiltered("what is due today, for everybody who wants to know")
        .tx(|tx| {
            for p in tx.all(PreferenceRow::query().filter(PreferenceRow::MORNING.is_not_null()))? {
                let there = local_time(Some(&p));
                let (today, clock) = (there.date_naive().to_string(), there.format("%H:%M").to_string());
                let told = tx.get::<ToldRow>(&p.id)?.is_some_and(|t| t.day >= today);
                if told || p.morning.as_ref().is_none_or(|m| *m > clock) || !tx.is_member(p.owner_id)? {
                    continue;
                }
                mark_told(tx, p.id, &today)?;
                if let Some(text) = due(tx, p.owner_id, &today)? {
                    let id = notice_id(p.owner_id, "due", &today);
                    if tx.get::<NoticeRow>(&id)?.is_none() {
                        tx.insert(&NoticeRow { id, owner_id: p.owner_id, kind: "due".into(), ticket_id: None, habit_id: None, by_user: None, text, at: now(), seen: false })?;
                    }
                }
            }
            Ok(())
        })
        .await
}
/// Open tickets of this user, and those they made for nobody. `None` if nothing is due.
fn due(tx: &Tx, user: UserId, today: &str) -> Result<Option<String>> {
    let theirs = TicketRow::ASSIGNEE_ID.eq(user).or(TicketRow::ASSIGNEE_ID.is_null().and(TicketRow::CREATED_BY.eq(user)));
    let q = TicketRow::query().filter(TicketRow::DUE_ON.le(today.to_string())).filter(TicketRow::CLOSED_AT.is_null()).filter(TicketRow::ARCHIVED.eq(false)).filter(theirs);
    let boards = tx.all(BoardRow::query().filter(BoardRow::ARCHIVED.eq(false)))?;
    let all: Vec<_> = tx.all(q.order(TicketRow::DUE_ON.desc()).order(TicketRow::DUE_TIME.asc()))?.into_iter().filter(|t| boards.iter().any(|b| b.id == t.board_id)).collect();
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
