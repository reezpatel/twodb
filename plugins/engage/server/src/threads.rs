//! Lists of conversations, one conversation, and changing them.
use crate::{Engage, Cx, invalid, not_found, now, ours, read_token, receive, token};
use engage_api::*;
use std::collections::BTreeSet;
use twodb_sdk::{Query, prelude::*};

type T = ThreadRow;
pub const PLACES: [&str; 4] = ["inbox", "archive", "spam", "trash"];
const VIEWS: [&str; 4] = ["snoozed", "starred", "sent", "all"];
/// How many mails come with their text.
const TEXTS: usize = 20;
/// Up to so many conversations with a label are read at once.
const LABELLED: u32 = 1000;

pub fn register(r: &mut Registrar<Engage>) {
    r.method(list);
    r.method(get);
    r.method(change);
    r.method(trash);
}

/// The user's accounts in the selected spaces, and whether that is all of them.
pub fn accounts(tx: &Tx<Engage>) -> Result<(Vec<Id<AccountRow>>, bool)> {
    let some: Vec<_> = tx.all(AccountRow::query())?.into_iter().filter(|a| a.state != "removing").map(|a| a.id).collect();
    let all = some.len() as u64 == tx.count(AccountRow::query().all_spaces())?;
    Ok((some, all))
}
/// The owner is always in it, as the indexes begin with it.
pub fn of_view(user: UserId, accounts: Option<&[Id<AccountRow>]>, view: &str) -> Query<T> {
    let mut q = T::query().filter(T::OWNER_ID.eq(user));
    if let Some(some) = accounts {
        q = q.filter(T::ACCOUNT_ID.is_in(some.iter().copied()));
    }
    let shown = |q: Query<T>| q.filter(T::PLACE.ne("spam")).filter(T::PLACE.ne("trash"));
    match view {
        "all" => shown(q),
        "sent" => shown(q).filter(T::HAS_SENT.eq(true)),
        "starred" => q.filter(T::STARRED.eq(true)),
        "snoozed" => q.filter(T::SNOOZED_UNTIL.gt(0)),
        "everywhere" => q,
        "inbox" => q.filter(T::PLACE.eq("inbox")).filter(T::SNOOZED_UNTIL.is_null()),
        place => q.filter(T::PLACE.eq(place)),
    }
}
fn fits(t: &T, view: &str) -> bool {
    let shown = !receive::is_bin(&t.place);
    match view {
        "all" => shown,
        "sent" => shown && t.has_sent,
        "starred" => t.starred,
        "snoozed" => t.snoozed_until.is_some(),
        "everywhere" => true,
        "inbox" => t.place == "inbox" && t.snoozed_until.is_none(),
        place => t.place == place,
    }
}
/// What a list is sorted by. Snoozed ones: who comes back first. All others: the newest first.
fn rank(view: &str, t: &T) -> i64 {
    if view == "snoozed" { t.snoozed_until.unwrap_or(0) } else { t.last_at }
}
fn from(q: Query<T>, view: &str, after: Option<(i64, Id<T>)>) -> Query<T> {
    let q = if view == "snoozed" { q.order(T::SNOOZED_UNTIL.asc()) } else { q.order(T::LAST_AT.desc()) };
    match after {
        None => q,
        Some((at, id)) if view == "snoozed" => q.filter(T::SNOOZED_UNTIL.ge(at)).filter(T::SNOOZED_UNTIL.gt(at).or(T::ID.gt(id))),
        Some((at, id)) => q.filter(T::LAST_AT.le(at)).filter(T::LAST_AT.lt(at).or(T::ID.gt(id))),
    }
}
fn is_unread(t: &T) -> bool {
    t.last_in_at > t.seen_at
}

/// Which conversations a list has.
pub struct Wanted<'a> {
    pub view: &'a str,
    /// `None`: all.
    pub accounts: Option<&'a [Id<AccountRow>]>,
    pub label: Option<Id<LabelRow>>,
    pub unread_only: bool,
}
/// The next `most` conversations of a list after this place.
pub fn page(tx: &Tx<Engage>, w: &Wanted, after: Option<(i64, Id<T>)>, most: usize) -> Result<Vec<T>> {
    let user = tx.user()?;
    let q = || {
        let q = of_view(user, w.accounts, w.view);
        if w.unread_only { q.filter(T::LAST_IN_AT.gt_column(T::SEEN_AT)) } else { q }
    };
    let Some(label) = w.label else { return tx.all(from(q(), w.view, after).limit(most as u32)) };
    let some = tx.all(ThreadLabelRow::query().filter(ThreadLabelRow::LABEL_ID.eq(label)).limit(LABELLED + 1))?;
    if some.len() <= LABELLED as usize {
        let mut all = vec![];
        for l in some {
            all.extend(tx.get::<T>(&l.thread_id)?);
        }
        all.retain(|t| fits(t, w.view) && (!w.unread_only || is_unread(t)) && w.accounts.is_none_or(|a| a.contains(&t.account_id)));
        let key = |t: &T| (if w.view == "snoozed" { rank(w.view, t) } else { -t.last_at }, t.id);
        if let Some((at, id)) = after {
            let last = (if w.view == "snoozed" { at } else { -at }, id);
            all.retain(|t| key(t) > last);
        }
        all.sort_by_key(key);
        all.truncate(most);
        return Ok(all);
    }
    // A common label: go through the list and look at each one.
    let (mut found, mut last, mut step) = (vec![], after, 200);
    while found.len() < most {
        let rows = tx.all(from(q(), w.view, last).limit(step))?;
        let Some(end) = rows.last() else { break };
        last = Some((rank(w.view, end), end.id));
        let ends = rows.len() < step as usize;
        for t in rows {
            if found.len() < most && tx.get::<ThreadLabelRow>(&(t.id, label))?.is_some() {
                found.push(t);
            }
        }
        if ends {
            break;
        }
        step = (step * 2).min(2000);
    }
    Ok(found)
}
pub fn info(tx: &Tx<Engage>, thread: T) -> Result<ThreadInfo> {
    // One after the other: with many at once, SQLite may choose the wrong index.
    let labels = tx.all(ThreadLabelRow::query().filter(ThreadLabelRow::THREAD_ID.eq(thread.id)))?;
    Ok(ThreadInfo { labels: labels.into_iter().map(|l| l.label_id).collect(), unread: is_unread(&thread), thread })
}
/// The place of the last one, if there are more.
pub fn cut<R>(rows: &mut Vec<R>, count: usize, place: impl Fn(&R) -> String) -> Option<String> {
    let more = rows.len() > count;
    rows.truncate(count);
    rows.last().filter(|_| more).map(place)
}

async fn list(cx: Cx, r: ListThreads) -> Result<ThreadPage> {
    if !PLACES.contains(&&*r.view) && !VIEWS.contains(&&*r.view) {
        return Err(invalid("There is no such list."));
    }
    let after = r.after.as_deref().map(read_token).transpose()?;
    let count = r.count.clamp(1, 200) as usize;
    cx.db()
        .tx(move |tx| {
            let (mut some, mut all) = accounts(tx)?;
            if !r.accounts.is_empty() {
                some.retain(|a| r.accounts.contains(a));
                all = false;
            }
            if some.is_empty() {
                return Ok(ThreadPage { threads: vec![], next: None });
            }
            let w = Wanted { view: &r.view, accounts: Some(&some[..]).filter(|_| !all), label: r.label, unread_only: r.unread_only };
            let mut rows = page(tx, &w, after, count + 1)?;
            let next = cut(&mut rows, count, |t| token(rank(&r.view, t), t.id));
            Ok(ThreadPage { threads: rows.into_iter().map(|t| info(tx, t)).collect::<Result<_>>()?, next })
        })
        .await
}
/// Conversations in the inbox with something new, for each account.
pub fn unread(tx: &Tx<Engage>, accounts: &[AccountRow]) -> Result<Vec<Unread>> {
    let user = tx.user()?;
    let one = |a: &AccountRow| {
        let q = of_view(user, None, "inbox").filter(T::ACCOUNT_ID.eq(a.id)).filter(T::LAST_IN_AT.gt_column(T::SEEN_AT));
        Ok(Unread { account: Some(a.id), line: None, count: tx.count(q)? as u32 })
    };
    accounts.iter().map(one).collect()
}

async fn get(cx: Cx, r: GetThread) -> Result<ThreadDetails> {
    cx.db()
        .tx(move |tx| {
            let thread = tx.get(&r.id)?.ok_or_else(not_found)?;
            let user = tx.user()?;
            let messages = tx.all(MessageRow::query().filter(MessageRow::OWNER_ID.eq(user)).filter(MessageRow::THREAD_ID.eq(r.id)).order(MessageRow::AT.asc()))?;
            let mut attachments = vec![];
            for m in &messages {
                attachments.extend(tx.all(AttachmentRow::query().filter(AttachmentRow::MESSAGE_ID.eq(m.id)))?);
            }
            let first = if r.older_texts { 0 } else { messages.len().saturating_sub(TEXTS) };
            let mut bodies = vec![];
            for m in &messages[first..] {
                bodies.extend(tx.get::<MessageBodyRow>(&m.id)?);
            }
            let ids: BTreeSet<_> = messages.iter().map(|m| m.id).collect();
            let mut drafts = tx.all(DraftRow::query().filter(DraftRow::ABOUT.is_not_null()).filter(DraftRow::STATE.ne("sent")).order(DraftRow::EDITED_AT.asc()))?;
            drafts.retain(|d| d.about.is_some_and(|a| ids.contains(&a)));
            Ok(ThreadDetails { info: info(tx, thread)?, messages, bodies, attachments, drafts })
        })
        .await
}

async fn change(cx: Cx, r: ChangeThreads) -> Result<()> {
    let mut ids = r.ids;
    ids.sort();
    ids.dedup();
    if ids.is_empty() || ids.len() > 500 {
        return Err(invalid("Choose 1 to 500 conversations."));
    }
    let snooze = r.snooze.map(|s| match s {
        // One in the past is over already.
        Snooze::Until { at } => Some(at).filter(|at| *at > now()),
        Snooze::Never => None,
    });
    cx.db()
        .tx(move |tx| {
            for l in &r.add_labels {
                tx.get::<LabelRow>(l)?.ok_or_else(not_found)?;
            }
            for id in ids {
                tx.edit(&id, |t: &mut T| {
                    if let Some(p) = &r.place {
                        (t.place, t.placed_for) = (p.clone(), t.last_at);
                    }
                    match r.read {
                        Some(true) => t.seen_at = t.seen_at.max(t.last_at),
                        Some(false) => t.seen_at = t.seen_at.min(t.last_in_at - 1).max(0),
                        None => {}
                    }
                    t.starred = r.starred.unwrap_or(t.starred);
                    t.muted = r.muted.unwrap_or(t.muted);
                    t.snoozed_until = snooze.unwrap_or(t.snoozed_until);
                })
                .map_err(ours)?;
                for l in &r.remove_labels {
                    if tx.get::<ThreadLabelRow>(&(id, *l))?.is_some() {
                        tx.delete::<ThreadLabelRow>(&(id, *l))?;
                    }
                }
                for l in &r.add_labels {
                    receive::add_label(tx, id, *l)?;
                }
            }
            Ok(())
        })
        .await
}
async fn trash(cx: Cx, r: TrashMessage) -> Result<()> {
    cx.db().edit(r.id, move |m: &mut MessageRow| m.trashed = !r.back).await.map(drop).map_err(ours)
}

// ---- What follows a change by the user, also one that was made offline ----

/// Runs with all rows.
pub fn thread_changed(tx: &Tx<Engage>, old: &T, new: &T) -> Result<()> {
    if old.place == new.place {
        return Ok(());
    }
    let mut place = new.place.clone();
    // Something came in that the user had not seen when moving it.
    if ["archive", "trash"].contains(&&*place) && !new.muted && new.placed_for < new.last_in_at {
        place = "inbox".into();
    }
    if place != new.place || (new.snoozed_until.is_some() && new.snoozed_until == old.snoozed_until) {
        tx.edit(&new.id, |t: &mut T| {
            t.place = place.clone();
            if t.snoozed_until == old.snoozed_until {
                t.snoozed_until = None;
            }
        })?;
    }
    if receive::is_bin(&old.place) != receive::is_bin(&place) || (receive::is_bin(&place) && old.place != place) {
        // From spam to trash: another 30 days.
        receive::bin(tx, "thread", new.id, false)?;
        receive::bin(tx, "thread", new.id, receive::is_bin(&place))?;
    }
    if old.place == "trash" && place != "trash" {
        // If all its mails were in the trash one by one, they come back with it.
        let all = tx.all(MessageRow::query().filter(MessageRow::OWNER_ID.eq(new.owner_id)).filter(MessageRow::THREAD_ID.eq(new.id)))?;
        if all.iter().all(|m| m.trashed) {
            for m in all {
                tx.edit(&m.id, |m: &mut MessageRow| m.trashed = false)?;
                receive::bin(tx, "message", m.id, false)?;
            }
            receive::count(tx, new.id, true)?;
        }
    }
    Ok(())
}
/// Runs with all rows.
pub fn message_changed(tx: &Tx<Engage>, new: &MessageRow) -> Result<()> {
    receive::bin(tx, "message", new.id, new.trashed)?;
    receive::count(tx, new.thread_id, true)?;
    let Some(t) = tx.get::<T>(&new.thread_id)? else { return Ok(()) };
    let left = tx.count(MessageRow::query().filter(MessageRow::OWNER_ID.eq(new.owner_id)).filter(MessageRow::THREAD_ID.eq(t.id)).filter(MessageRow::TRASHED.eq(false)))?;
    // The last one takes the conversation with it, and the first one back brings it back.
    let place = match (left, new.trashed) {
        (0, true) if t.place != "spam" => "trash",
        (1.., false) if t.place == "trash" => "inbox",
        _ => return Ok(()),
    };
    if t.place != place {
        tx.edit(&t.id, |t: &mut T| (t.place, t.placed_for) = (place.into(), t.last_at))?;
        receive::bin(tx, "thread", t.id, place == "trash")?;
    }
    Ok(())
}
