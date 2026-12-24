//! What happens by itself: users are told what is due, boards are cleared, members and spaces go, and old things are deleted at night.
use crate::{Cx, DAY, MINUTE, Tacktick, Tx, activity::{self, change}, follow::{self, mark_told}, store::Store, tables::{CounterRow, ToldRow, WantedRow}};
use std::time::Instant;
use tacktick_api::*;
use tacktick_core::{local_time, notices::{due, notice_id}, now};
use twodb_contract::Planned;
use twodb_sdk::{Query, kernel::{MemberRemoved, SpaceDeleting}, prelude::*};

/// Rows that are deleted in one transaction, so that others do not have to wait.
const SOME: u32 = 200;
const ACTIVITY_KEPT: i64 = 2 * 365 * DAY;
/// A file that did not arrive in this time will not come any more.
const UPLOAD: i64 = 7 * DAY;

pub fn register(r: &mut Registrar<Tacktick>) {
    r.job(clear);
    r.every("morning", Duration::from_secs(300), morning);
    r.cron("tidy", "41 3 * * *", tidy);
    r.on(member_removed);
    r.on(space_deleting);
}
pub fn clear_job(board: Id<BoardRow>) -> Planned<Clear> {
    Clear { board }.key(format!("clear/{board}")).low_priority()
}

/// In steps. If it stops in between or runs twice, it goes on with what is left.
async fn clear(cx: Cx, job: Clear) -> Result<()> {
    let began = Instant::now();
    loop {
        let more = cx.db().unfiltered("the tickets of a deleted board").tx(move |tx| clear_some(tx, job.board)).await?;
        if !more {
            return Ok(());
        }
        if began.elapsed().as_millis() as i64 > 4 * MINUTE {
            return cx.enqueue(clear_job(job.board)).await;
        }
        // Others want to write too.
        tokio::task::yield_now().await;
    }
}
/// Whether there is more to do.
fn clear_some(tx: &Tx, board: Id<BoardRow>) -> Result<bool> {
    // It is there, so nothing of it may go.
    if tx.get::<BoardRow>(&board)?.is_some() {
        return Ok(false);
    }
    let some = tx.all(TicketRow::query().filter(TicketRow::BOARD_ID.eq(board)).limit(SOME))?;
    for t in &some {
        follow::clear_rest(tx, t.id)?;
        tx.delete::<TicketRow>(&t.id)?;
    }
    if some.is_empty() && tx.get::<CounterRow>(&board)?.is_some() {
        tx.delete::<CounterRow>(&board)?;
    }
    Ok(!some.is_empty())
}

/// Their open tickets need somebody else. Habits stay, but are over.
async fn member_removed(cx: Cx, e: MemberRemoved) -> Result<()> {
    cx.db()
        .unfiltered("somebody left")
        .tx(move |tx| {
            // They are back already.
            if tx.is_member(e.user)? {
                return Ok(());
            }
            for t in tx.all(TicketRow::query().filter(TicketRow::ASSIGNEE_ID.eq(e.user)).filter(TicketRow::CLOSED_AT.is_null()))? {
                tx.edit(&t.id, |t: &mut TicketRow| (t.assignee_id, t.edited_at) = (None, now()))?;
                activity::add(tx, t.id, "changed", vec![change("assignee", Some(e.user.to_string()), None)])?;
                tx.emit(TicketChanged { ticket: t.id, board: t.board_id, fields: vec!["assignee".into()] })?;
            }
            for w in tx.all(TicketWatcherRow::query().filter(TicketWatcherRow::USER_ID.eq(e.user)))? {
                tx.delete::<TicketWatcherRow>(&(w.ticket_id, w.user_id))?;
            }
            for h in tx.all(HabitRow::query().filter(HabitRow::OWNER_ID.eq(e.user)).filter(HabitRow::ARCHIVED.eq(false)))? {
                tx.edit(&h.id, |h: &mut HabitRow| h.archived = true)?;
            }
            Ok(())
        })
        .await
}
/// The kernel would delete the boards, but not their tickets. Habits need no help.
async fn space_deleting(cx: Cx, e: SpaceDeleting) -> Result<()> {
    cx.db()
        .unfiltered("a space is deleted")
        .tx(move |tx| {
            for b in tx.all(BoardRow::query().in_spaces(&[e.space]))? {
                // It was moved to another one.
                if tx.spaces_of::<BoardRow>(&b.id)?.iter().any(|s| *s != e.space) {
                    continue;
                }
                tx.delete::<BoardRow>(&b.id)?;
                follow::board_deleted(tx, b.id)?;
            }
            Ok(())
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
                if let Some(text) = due(&Store(tx), p.owner_id, &today)? {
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

async fn tidy(cx: Cx) -> Result<()> {
    let old = || ActivityRow::query().filter(ActivityRow::AT.lt(now() - ACTIVITY_KEPT));
    while cx.db().unfiltered("activity of long ago").tx(move |tx| delete_some(tx, old(), |a| a.id)).await? {
        tokio::task::yield_now().await;
    }
    // What was not there soon after its ticket was deleted.
    while cx.db().unfiltered("what new tickets wanted").tx(|tx| delete_some(tx, WantedRow::query(), |w| w.id)).await? {
        tokio::task::yield_now().await;
    }
    // If a job was given up, e.g. as its user has left.
    let left = |tx: &Tx| {
        let mut left = vec![];
        for c in tx.all(CounterRow::query())? {
            if tx.get::<BoardRow>(&c.id)?.is_none() {
                left.push(c.id);
            }
        }
        Ok::<_, Error>(left)
    };
    for board in cx.db().unfiltered("deleted boards that still have tickets").tx(left).await? {
        clear(cx.clone(), Clear { board }).await?;
    }
    cx.db().unfiltered("what ended up in several spaces").tx(|tx| one_space::<BoardRow>(tx).and_then(|_| one_space::<HabitRow>(tx))).await?;
    cx.db().unfiltered("sub-tickets of a deleted ticket").tx(alone).await?;
    lost_files(&cx).await
}
/// A sub-ticket that was made offline, while the one above it was deleted. When it arrives, that one may still follow.
fn alone(tx: &Tx) -> Result<()> {
    for t in tx.all(TicketRow::query().filter(TicketRow::PARENT_ID.is_not_null()))? {
        if let Some(p) = t.parent_id && tx.get::<TicketRow>(&p)?.is_none() {
            tx.edit(&t.id, |t: &mut TicketRow| t.parent_id = None)?;
        }
    }
    Ok(())
}
/// An app can add a row with several spaces while it is offline, which no check sees.
fn one_space<R: Row<Contract = Contract>>(tx: &Tx) -> Result<()> {
    for r in tx.all(R::query())? {
        let spaces = tx.spaces_of::<R>(&r.key())?;
        if spaces.len() > 1 {
            tx.set_spaces::<R>(&r.key(), &spaces[..1])?;
        }
    }
    Ok(())
}
fn delete_some<R: Row<Contract = Contract>>(tx: &Tx, q: Query<R>, key: impl Fn(&R) -> R::Key) -> Result<bool> {
    let rows = tx.all(q.limit(SOME))?;
    rows.iter().try_for_each(|r| tx.delete::<R>(&key(r)))?;
    Ok(rows.len() == SOME as usize)
}
/// Rows whose file was never sent.
async fn lost_files(cx: &Cx) -> Result<()> {
    let old = TicketFileRow::query().filter(TicketFileRow::ADDED_AT.lt(now() - UPLOAD));
    for f in cx.db().unfiltered("files that did not arrive").all(old).await? {
        let lost = match f.file {
            None => true,
            Some(id) => match cx.files().unfiltered("whether it has arrived").finish(&f, id).await {
                Err(e) if e.code == "file.not_uploaded" => true,
                // The next night will tell.
                Err(e) if e.code != "file.no_storage" => {
                    warn!(code = %e.code, detail = e.detail, "a file cannot be checked");
                    false
                }
                _ => false,
            },
        };
        if lost && cx.db().unfiltered("a file that did not arrive").get::<TicketFileRow>(f.key()).await?.is_some() {
            cx.db().unfiltered("a file that did not arrive").delete::<TicketFileRow>(f.key()).await?;
        }
    }
    Ok(())
}
