//! What happens by itself: snoozed conversations come back, trash is emptied, and removed accounts are cleared.
use crate::{
    Cx, Engage, calendar, contacts,
    providers::{self, place},
    receive, send, sms,
    tables::{BinRow, CursorRow, FetchedRow, HeadRow, InviteRow, MentionRow, SendRow},
};
use engage_api::*;
use engage_core::rules::{DAY, MINUTE, is_bin, now};
use std::time::Instant;
use twodb_contract::Planned;
use twodb_sdk::{
    Query,
    kernel::{MemberAdded, MemberRemoved, SpaceDeleting},
    prelude::*,
};

/// Rows that are deleted in one transaction, so that others do not have to wait.
const SOME: u32 = 100;
/// Trash and spam are kept this long.
const KEPT: i64 = 30 * DAY;

pub fn register(r: &mut Registrar<Engage>) {
    r.job(clear);
    r.every("wake", Duration::from_secs(60), wake);
    r.every("access", Duration::from_secs(3600), access);
    r.cron("tidy", "17 3 * * *", tidy);
    r.on(space_deleting);
    r.on(async |cx: Cx, e: MemberAdded| {
        cx.restart_worker("watch");
        calendar::joined(cx, e).await
    });
    r.on(async |cx: Cx, e: MemberRemoved| {
        cx.restart_worker("watch");
        calendar::left(cx, e).await
    });
}
pub fn clear_job(what: &str, id: impl std::fmt::Display) -> Planned<Clear> {
    Clear { what: what.into(), id: id.to_string() }.key(format!("clear/{id}")).low_priority()
}

async fn wake(cx: Cx) -> Result<()> {
    cx.db()
        .unfiltered("snoozed conversations, and SMS that wait too long")
        .tx(|tx| {
            // For each user, as the index begins with the owner.
            for m in tx.members()? {
                let due = ThreadRow::query()
                    .filter(ThreadRow::OWNER_ID.eq(m.user))
                    .filter(ThreadRow::SNOOZED_UNTIL.gt(0))
                    .filter(ThreadRow::SNOOZED_UNTIL.le(now()));
                for t in tx.all(due.limit(1000))? {
                    tx.edit(&t.id, |t: &mut ThreadRow| {
                        t.snoozed_until = None;
                        if !is_bin(&t.place) {
                            t.place = "inbox".into();
                        }
                    })?;
                }
            }
            sms::check(tx)
        })
        .await
}

/// Tells once, a day before an access ends.
async fn access(cx: Cx) -> Result<()> {
    cx.db()
        .unfiltered("accounts whose access ends soon")
        .tx(|tx| {
            for a in tx.all(AccountRow::query().filter(AccountRow::ACCESS_UNTIL.gt(0)))? {
                let until = a.access_until.unwrap_or(0);
                if until > now() + DAY || until < now() || ["needs_sign_in", "removing"].contains(&&*a.state) {
                    continue;
                }
                let (key, told) = ((a.id, "access".to_string()), Some(until.to_string()));
                match tx.get::<CursorRow>(&key)? {
                    Some(c) if c.cursor == told => continue,
                    Some(_) => drop(tx.edit(&key, |c: &mut CursorRow| c.cursor = told)?),
                    None => tx.insert(&CursorRow {
                        account_id: a.id,
                        what: key.1,
                        cursor: told,
                        done: true,
                        checked_at: now(),
                        failures: 0,
                        next_at: 0,
                    })?,
                }
                tx.emit_about(AccountFailed { account: a.id }, &a)?;
            }
            Ok(())
        })
        .await
}

/// With its mails. `fetched` keeps the notes, so that they do not come back.
fn delete_thread(tx: &Tx<Engage>, t: &ThreadRow) -> Result<()> {
    for m in tx.all(MessageRow::query().filter(MessageRow::OWNER_ID.eq(t.owner_id)).filter(MessageRow::THREAD_ID.eq(t.id)))? {
        delete_message(tx, m.id)?;
    }
    for m in tx.all(MentionRow::query().filter(MentionRow::THREAD_ID.eq(t.id)))? {
        tx.delete::<MentionRow>(&(m.account_id, m.header_id))?;
    }
    receive::bin(tx, "thread", t.id, false)?;
    tx.delete::<ThreadRow>(&t.id)
}
fn delete_message(tx: &Tx<Engage>, id: Id<MessageRow>) -> Result<()> {
    if tx.get::<HeadRow>(&id)?.is_some() {
        tx.delete::<HeadRow>(&id)?;
    }
    if tx.get::<MessageBodyRow>(&id)?.is_some() {
        tx.delete::<MessageBodyRow>(&id)?;
    }
    receive::bin(tx, "message", id, false)?;
    if tx.get::<MessageRow>(&id)?.is_some() { tx.delete::<MessageRow>(&id) } else { Ok(()) }
}

/// Every night.
async fn tidy(cx: Cx) -> Result<()> {
    let db = || cx.db().unfiltered("the nightly clean-up");
    let mut after = 0;
    loop {
        // Those that are looked at but stay must not come again.
        let next = db()
            .tx(move |tx| {
                let until = now() - KEPT;
                let some = tx.all(
                    BinRow::query().filter(BinRow::SINCE.le(until)).filter(BinRow::SINCE.gt(after)).order(BinRow::SINCE.asc()).limit(SOME),
                )?;
                let Some(last) = some.last().map(|b| b.since) else { return Ok(None) };
                // All with the same time belong together.
                let all = tx.all(BinRow::query().filter(BinRow::SINCE.le(last)).filter(BinRow::SINCE.gt(after)))?;
                for b in all {
                    empty(tx, b, until)?;
                }
                Ok::<_, Error>(Some(last))
            })
            .await?;
        match next {
            Some(last) => after = last,
            None => break,
        }
    }
    db().tx(|tx| {
        // Apps that are offline see for a while that it was sent.
        for d in tx.all(DraftRow::query().filter(DraftRow::STATE.eq("sent")).filter(DraftRow::EDITED_AT.lt(now() - 7 * DAY)))? {
            if tx.get::<SendRow>(&d.id)?.is_none_or(|s| s.state == "done") {
                send::drop_invite(tx, d.id)?;
                tx.delete::<DraftRow>(&d.id)?;
            }
        }
        for s in tx.all(SendRow::query().filter(SendRow::STATE.eq("done")).filter(SendRow::BEGAN_AT.lt(now() - 366 * DAY)))? {
            tx.delete::<SendRow>(&s.id)?;
        }
        // If clearing was given up.
        for a in tx.all(AccountRow::query().filter(AccountRow::STATE.eq("removing")))? {
            tx.enqueue(clear_job("account", a.id))?;
        }
        Ok(())
    })
    .await
}
fn empty(tx: &Tx<Engage>, b: BinRow, until: i64) -> Result<()> {
    let gone = |tx: &Tx<Engage>, b: BinRow| tx.delete::<BinRow>(&(b.what, b.id));
    if b.what == "thread" {
        let t: Option<ThreadRow> = tx.get(&b.id.parse().map_err(|_| Error::internal("a wrong id"))?)?;
        return match t {
            Some(t) if !is_bin(&t.place) => gone(tx, b),
            // Something came in meanwhile, e.g. more spam. That has 30 days of its own.
            Some(t) if t.last_at > until => Ok(()),
            Some(t) => delete_thread(tx, &t),
            None => gone(tx, b),
        };
    }
    let m: Option<MessageRow> = tx.get(&b.id.parse().map_err(|_| Error::internal("a wrong id"))?)?;
    match m {
        Some(m) if m.trashed => {
            delete_message(tx, m.id)?;
            receive::count(tx, m.thread_id, true)
        }
        _ => gone(tx, b),
    }
}

/// Deletes some of these rows, and says whether there may be more.
pub fn some<R: Row<Contract = Contract>>(tx: &Tx<Engage>, q: Query<R>, delete: impl Fn(&Tx<Engage>, R) -> Result<()>) -> Result<bool> {
    let rows = tx.all(q.limit(SOME))?;
    let more = rows.len() == SOME as usize;
    rows.into_iter().try_for_each(|r| delete(tx, r))?;
    Ok(more)
}
/// In steps. Everything can be done twice.
async fn clear(cx: Cx, job: Clear) -> Result<()> {
    let (began, wrong) = (Instant::now(), |_| Error::internal("a wrong id"));
    loop {
        let (what, id) = (job.what.clone(), job.id.clone());
        let more = cx
            .db()
            .unfiltered("deleting what belonged to something that was removed")
            .tx(move |tx| match &*what {
                "account" => clear_account(tx, id.parse().map_err(wrong)?),
                "label" => {
                    let id = id.parse::<Id<LabelRow>>().map_err(wrong)?;
                    let a = some(tx, ThreadLabelRow::query().filter(ThreadLabelRow::LABEL_ID.eq(id)), |tx, l| tx.delete::<ThreadLabelRow>(&(l.thread_id, l.label_id)))?;
                    let b = some(tx, SmsThreadLabelRow::query().filter(SmsThreadLabelRow::LABEL_ID.eq(id)), |tx, l| tx.delete::<SmsThreadLabelRow>(&(l.thread_id, l.label_id)))?;
                    Ok(a || b)
                }
                "calendar" => calendar::clear(tx, id.parse().map_err(wrong)?),
                "contacts" => {
                    let account = id.parse().map_err(wrong)?;
                    // They were switched on again.
                    if tx.get(&account)?.is_some_and(|a: AccountRow| a.contacts && a.state != "removing") {
                        Ok(false)
                    } else {
                        contacts::clear(tx, account)
                    }
                }
                "line" => sms::clear_line(tx, id.parse().map_err(wrong)?),
                "sms_thread" => sms::clear_thread(tx, id.parse().map_err(wrong)?),
                _ => Ok(false),
            })
            .await?;
        if !more {
            return Ok(());
        }
        if began.elapsed().as_millis() as i64 > 4 * MINUTE {
            return cx.enqueue(Clear { what: job.what, id: job.id.clone() }.key(format!("clear/{}", job.id)).low_priority()).await;
        }
        // Others want to write too.
        tokio::task::yield_now().await;
    }
}
fn clear_account(tx: &Tx<Engage>, id: Id<AccountRow>) -> Result<bool> {
    tx.encrypted_kv().delete(&place(id))?;
    calendar::remove_all_of(tx, id)?;
    let owner = match tx.get::<AccountRow>(&id)? {
        Some(a) => Some(a.owner_id),
        None => tx.first(ThreadRow::query().filter(ThreadRow::ACCOUNT_ID.eq(id)))?.map(|t| t.owner_id),
    };
    let more = some(tx, DraftRow::query().filter(DraftRow::ACCOUNT_ID.eq(id)), |tx, d| {
        if tx.get::<SendRow>(&d.id)?.is_some() {
            tx.delete::<SendRow>(&d.id)?;
        }
        send::drop_invite(tx, d.id)?;
        tx.delete::<DraftRow>(&d.id)
    })? || some(tx, ThreadRow::query().filter(ThreadRow::ACCOUNT_ID.eq(id)), |tx, t| delete_thread(tx, &t))?
        || some(tx, HeadRow::query().filter(HeadRow::ACCOUNT_ID.eq(id)), |tx, h| delete_message(tx, h.id))?
        || some(tx, MentionRow::query().filter(MentionRow::ACCOUNT_ID.eq(id)), |tx, m| {
            tx.delete::<MentionRow>(&(m.account_id, m.header_id))
        })?
        || some(tx, FetchedRow::query().filter(FetchedRow::ACCOUNT_ID.eq(id)), |tx, f| {
            tx.delete::<FetchedRow>(&(f.account_id, f.remote_id))
        })?
        || some(tx, CursorRow::query().filter(CursorRow::ACCOUNT_ID.eq(id)), |tx, c| tx.delete::<CursorRow>(&(c.account_id, c.what)))?
        || some(tx, InviteRow::query().filter(InviteRow::ACCOUNT_ID.eq(id)), |tx, i| tx.delete::<InviteRow>(&i.id))?
        || contacts::clear(tx, id)?;
    if more {
        return Ok(true);
    }
    // The people of all accounts are in one list. Without any account, only decisions about them stay.
    if let Some(user) = owner
        && tx.count(AccountRow::query().filter(AccountRow::OWNER_ID.eq(user)).filter(AccountRow::ID.ne(id)))? == 0
    {
        let known = SenderRow::query()
            .filter(SenderRow::OWNER_ID.eq(user))
            .filter(SenderRow::SHOW_IMAGES.eq(false))
            .filter(SenderRow::BLOCKED.eq(false));
        if some(tx, known, |tx, s| tx.delete::<SenderRow>(&s.id))? {
            return Ok(true);
        }
    }
    if tx.get::<AccountRow>(&id)?.is_some() {
        tx.delete::<AccountRow>(&id)?;
    }
    Ok(false)
}

/// The kernel deletes only the accounts themselves. Everything else, and the passwords, go here.
async fn space_deleting(cx: Cx, e: SpaceDeleting) -> Result<()> {
    let gone = cx
        .db()
        .unfiltered("a space is deleted")
        .tx(move |tx| {
            let mut gone = vec![];
            for a in tx.all(AccountRow::query().in_spaces(&[e.space]))? {
                // It was moved, or is in another space as well.
                if tx.spaces_of::<AccountRow>(&a.id)?.iter().any(|s| *s != e.space) {
                    continue;
                }
                tx.edit(&a.id, |a: &mut AccountRow| a.state = "removing".into())?;
                tx.encrypted_kv().delete(&place(a.id))?;
                tx.enqueue(clear_job("account", a.id))?;
                gone.push(a.id);
            }
            // Those of accounts are among them.
            for c in tx.all(CalendarRow::query().in_spaces(&[e.space]))? {
                if tx.spaces_of::<CalendarRow>(&c.id)?.iter().all(|s| *s == e.space) {
                    calendar::remove(tx, c.id)?;
                }
            }
            for l in tx.all(SmsLineRow::query().in_spaces(&[e.space]))? {
                if tx.spaces_of::<SmsLineRow>(&l.id)?.iter().all(|s| *s == e.space) {
                    tx.delete::<SmsLineRow>(&l.id)?;
                    tx.enqueue(clear_job("line", l.id))?;
                }
            }
            Ok::<_, Error>(gone)
        })
        .await?;
    gone.into_iter().for_each(|id| providers::forget(&cx, id));
    cx.restart_worker("watch");
    Ok(())
}
