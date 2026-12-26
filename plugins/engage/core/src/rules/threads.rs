//! Lists of conversations, one conversation, and changing them.
use super::{cut, invalid, is_bin, not_found, now, ours, read_token, store::{Also, Changes, Rows}, token};
use engage_api::*;
use std::collections::BTreeSet;
use twodb_contract::{Query, prelude::*};

type T = ThreadRow;
pub const PLACES: [&str; 4] = ["inbox", "archive", "spam", "trash"];
const VIEWS: [&str; 4] = ["snoozed", "starred", "sent", "all"];
/// How many mails come with their text.
const TEXTS: usize = 20;
/// Up to so many conversations with a label are read at once.
const LABELLED: u32 = 1000;

/// The user's accounts in the selected spaces, and whether that is all of them.
pub fn accounts(s: &impl Rows) -> Result<(Vec<Id<AccountRow>>, bool)> {
    let some: Vec<_> = s.all(AccountRow::query())?.into_iter().filter(|a| a.state != "removing").map(|a| a.id).collect();
    let all = some.len() as u64 == s.count(AccountRow::query().all_spaces())?;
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
    let shown = !is_bin(&t.place);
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

// The server wakes a snoozed conversation when its time has come. A device without a network must not wait for that, but it does
// not write it either: opened days later, that would undo what the user did elsewhere meanwhile.

fn is_due(t: &T) -> bool {
    t.snoozed_until.is_some_and(|at| at <= now())
}
fn wake(t: &mut T) {
    t.snoozed_until = None;
    if !is_bin(&t.place) {
        t.place = "inbox".into();
    }
}
/// The conversation as the server has it, or will have it soon.
pub fn one(s: &impl Rows, id: Id<T>) -> Result<Option<T>> {
    let mut t = s.get::<T>(&id)?;
    if let Some(t) = t.as_mut().filter(|t| on_device(s) && is_due(t)) {
        wake(t);
    }
    Ok(t)
}
/// On a device: those that are due and not woken yet. There are few, or none.
fn due<S: Rows>(s: &S, user: UserId) -> Result<Vec<T>> {
    if !S::ON_DEVICE {
        return Ok(vec![]);
    }
    let mut all = s.all(T::query().filter(T::OWNER_ID.eq(user)).filter(T::SNOOZED_UNTIL.gt(0)).filter(T::SNOOZED_UNTIL.le(now())))?;
    all.iter_mut().for_each(wake);
    Ok(all)
}
/// Without those that `due` gives.
fn others<S: Rows>(_: &S, q: Query<T>) -> Query<T> {
    if S::ON_DEVICE { q.filter(T::SNOOZED_UNTIL.is_null().or(T::SNOOZED_UNTIL.gt(now()))) } else { q }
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
pub fn page(s: &impl Rows, w: &Wanted, after: Option<(i64, Id<T>)>, most: usize) -> Result<Vec<T>> {
    let user = s.user()?;
    let q = || {
        let q = of_view(user, w.accounts, w.view);
        others(s, if w.unread_only { q.filter(T::LAST_IN_AT.gt_column(T::SEEN_AT)) } else { q })
    };
    let wanted = |t: &T| fits(t, w.view) && (!w.unread_only || is_unread(t)) && w.accounts.is_none_or(|a| a.contains(&t.account_id));
    let key = |t: &T| (if w.view == "snoozed" { rank(w.view, t) } else { -t.last_at }, t.id);
    let sorted = |mut all: Vec<T>| {
        if let Some((at, id)) = after {
            let last = (if w.view == "snoozed" { at } else { -at }, id);
            all.retain(|t| key(t) > last);
        }
        all.sort_by_key(key);
        all.truncate(most);
        all
    };
    let mut woken = due(s, user)?;
    woken.retain(|t| wanted(t));
    let Some(label) = w.label else {
        let mut all = s.all(from(q(), w.view, after).limit(most as u32))?;
        if !woken.is_empty() {
            all.extend(woken);
            all = sorted(all);
        }
        return Ok(all);
    };
    let some = s.all(ThreadLabelRow::query().filter(ThreadLabelRow::LABEL_ID.eq(label)).limit(LABELLED + 1))?;
    if some.len() <= LABELLED as usize {
        let mut all = vec![];
        for l in some {
            all.extend(one(s, l.thread_id)?);
        }
        all.retain(wanted);
        return Ok(sorted(all));
    }
    // A common label: go through the list and look at each one.
    let (mut found, mut last, mut step) = (vec![], after, 200);
    while found.len() < most {
        let rows = s.all(from(q(), w.view, last).limit(step))?;
        let Some(end) = rows.last() else { break };
        last = Some((rank(w.view, end), end.id));
        let ends = rows.len() < step as usize;
        for t in rows {
            if found.len() < most && s.get::<ThreadLabelRow>(&(t.id, label))?.is_some() {
                found.push(t);
            }
        }
        if ends {
            break;
        }
        step = (step * 2).min(2000);
    }
    let mut more = false;
    for t in woken {
        if s.get::<ThreadLabelRow>(&(t.id, label))?.is_some() {
            found.push(t);
            more = true;
        }
    }
    Ok(if more { sorted(found) } else { found })
}
pub fn info(s: &impl Rows, thread: T) -> Result<ThreadInfo> {
    // One after the other: with many at once, SQLite may choose the wrong index.
    let all = s.all(ThreadLabelRow::query().filter(ThreadLabelRow::THREAD_ID.eq(thread.id)))?;
    let mut labels = vec![];
    for l in all {
        // On a device, one that was deleted may still be here. A job on the server takes it off.
        if !on_device(s) || s.get::<LabelRow>(&l.label_id)?.is_some() {
            labels.push(l.label_id);
        }
    }
    Ok(ThreadInfo { labels, unread: is_unread(&thread), thread })
}
pub(super) fn on_device<S: Rows>(_: &S) -> bool {
    S::ON_DEVICE
}

pub fn list(s: &impl Rows, r: ListThreads) -> Result<ThreadPage> {
    if !PLACES.contains(&&*r.view) && !VIEWS.contains(&&*r.view) {
        return Err(invalid("There is no such list."));
    }
    let after = r.after.as_deref().map(read_token).transpose()?;
    let count = r.count.clamp(1, 200) as usize;
    let (mut some, mut all) = accounts(s)?;
    if !r.accounts.is_empty() {
        some.retain(|a| r.accounts.contains(a));
        all = false;
    }
    if some.is_empty() {
        return Ok(ThreadPage { threads: vec![], next: None });
    }
    let w = Wanted { view: &r.view, accounts: Some(&some[..]).filter(|_| !all), label: r.label, unread_only: r.unread_only };
    let mut rows = page(s, &w, after, count + 1)?;
    let next = cut(&mut rows, count, |t| token(rank(&r.view, t), t.id));
    Ok(ThreadPage { threads: rows.into_iter().map(|t| info(s, t)).collect::<Result<_>>()?, next })
}
/// Conversations in the inbox with something new, for each account.
pub fn unread(s: &impl Rows, accounts: &[AccountRow]) -> Result<Vec<Unread>> {
    let user = s.user()?;
    let woken = due(s, user)?;
    let one = |a: &AccountRow| {
        let q = of_view(user, None, "inbox").filter(T::ACCOUNT_ID.eq(a.id)).filter(T::LAST_IN_AT.gt_column(T::SEEN_AT));
        let more = woken.iter().filter(|t| t.account_id == a.id && t.place == "inbox" && is_unread(t)).count();
        Ok(Unread { account: Some(a.id), line: None, count: s.count(q)? as u32 + more as u32 })
    };
    accounts.iter().map(one).collect()
}

pub fn get(s: &impl Rows, r: GetThread) -> Result<ThreadDetails> {
    let thread = one(s, r.id)?.ok_or_else(not_found)?;
    let user = s.user()?;
    let messages = s.all(MessageRow::query().filter(MessageRow::OWNER_ID.eq(user)).filter(MessageRow::THREAD_ID.eq(r.id)).order(MessageRow::AT.asc()))?;
    let mut attachments = vec![];
    for m in &messages {
        attachments.extend(s.all(AttachmentRow::query().filter(AttachmentRow::MESSAGE_ID.eq(m.id)))?);
    }
    let first = if r.older_texts { 0 } else { messages.len().saturating_sub(TEXTS) };
    let mut bodies = vec![];
    for m in &messages[first..] {
        bodies.extend(s.get::<MessageBodyRow>(&m.id)?);
    }
    let ids: BTreeSet<_> = messages.iter().map(|m| m.id).collect();
    let mut drafts = s.all(DraftRow::query().filter(DraftRow::ABOUT.is_not_null()).filter(DraftRow::STATE.ne("sent")).order(DraftRow::EDITED_AT.asc()))?;
    drafts.retain(|d| d.about.is_some_and(|a| ids.contains(&a)));
    Ok(ThreadDetails { info: info(s, thread)?, messages, bodies, attachments, drafts })
}

pub fn change(s: &impl Changes, r: ChangeThreads) -> Result<()> {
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
    for l in &r.add_labels {
        s.get::<LabelRow>(l)?.ok_or_else(not_found)?;
    }
    for id in ids {
        if on_device(s) && s.get::<T>(&id)?.is_some_and(|t| is_due(&t)) {
            // Now the user does something with it. By itself, so that a place that is the same afterwards is sent as well.
            s.edit(&id, wake)?;
        }
        s.edit(&id, |t: &mut T| {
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
            if s.get::<ThreadLabelRow>(&(id, *l))?.is_some() {
                s.delete::<ThreadLabelRow>(&(id, *l))?;
            }
        }
        for l in &r.add_labels {
            add_label(s, id, *l)?;
        }
    }
    Ok(())
}
pub fn mail(s: &impl Rows, r: GetMail) -> Result<Mail> {
    let message = s.get::<MessageRow>(&r.id)?.ok_or_else(not_found)?;
    let text = s.get::<MessageBodyRow>(&r.id)?.map(|b| b.text).unwrap_or_default();
    let attachments = s.all(AttachmentRow::query().filter(AttachmentRow::MESSAGE_ID.eq(r.id)))?;
    Ok(Mail { message, text, attachments })
}
pub fn trash(s: &impl Changes, r: TrashMessage) -> Result<()> {
    s.edit(&r.id, |m: &mut MessageRow| m.trashed = !r.back).map(drop).map_err(ours)
}
pub fn add_label(s: &impl Changes, thread_id: Id<ThreadRow>, label_id: Id<LabelRow>) -> Result<()> {
    if s.get::<ThreadLabelRow>(&(thread_id, label_id))?.is_some() {
        return Ok(());
    }
    s.insert(&ThreadLabelRow { thread_id, label_id })
}
fn bin<T>(s: &impl Changes, what: &'static str, id: Id<T>, is_in: bool) -> Result<()> {
    s.also(Also::Bin { what, id: &id.to_string(), is_in })
}

// ---- What follows a change by the user, also one that was made offline ----

pub fn changed(s: &impl Changes, old: Option<&T>, new: Option<&T>) -> Result<()> {
    let (Some(old), Some(new)) = (old, new) else { return Ok(()) };
    if old.place == new.place {
        return Ok(());
    }
    let mut place = new.place.clone();
    // Something came in that the user had not seen when moving it.
    if ["archive", "trash"].contains(&&*place) && !new.muted && new.placed_for < new.last_in_at {
        place = "inbox".into();
    }
    if place != new.place || (new.snoozed_until.is_some() && new.snoozed_until == old.snoozed_until) {
        s.edit(&new.id, |t: &mut T| {
            t.place = place.clone();
            if t.snoozed_until == old.snoozed_until {
                t.snoozed_until = None;
            }
        })?;
    }
    if is_bin(&old.place) != is_bin(&place) || (is_bin(&place) && old.place != place) {
        // From spam to trash: another 30 days.
        bin(s, "thread", new.id, false)?;
        bin(s, "thread", new.id, is_bin(&place))?;
    }
    if old.place == "trash" && place != "trash" {
        // If all its mails were in the trash one by one, they come back with it.
        let all = s.all(MessageRow::query().filter(MessageRow::OWNER_ID.eq(new.owner_id)).filter(MessageRow::THREAD_ID.eq(new.id)))?;
        if all.iter().all(|m| m.trashed) {
            // The user moves them too, so none of them is a new one that has to go to the inbox.
            let newest = all.iter().map(|m| m.at).max().unwrap_or(0);
            if place == "archive" && newest > new.placed_for {
                s.edit(&new.id, |t: &mut T| t.placed_for = newest)?;
            }
            for m in all {
                s.edit(&m.id, |m: &mut MessageRow| m.trashed = false)?;
                bin(s, "message", m.id, false)?;
            }
            s.also(Also::Recount(new.id))?;
        }
    }
    Ok(())
}
pub fn message_changed(s: &impl Changes, old: Option<&MessageRow>, new: Option<&MessageRow>) -> Result<()> {
    let (Some(old), Some(new)) = (old, new) else { return Ok(()) };
    if old.trashed == new.trashed {
        return Ok(());
    }
    bin(s, "message", new.id, new.trashed)?;
    s.also(Also::Recount(new.thread_id))?;
    let Some(t) = s.get::<T>(&new.thread_id)? else { return Ok(()) };
    let of = |q: Query<MessageRow>| q.filter(MessageRow::OWNER_ID.eq(new.owner_id)).filter(MessageRow::THREAD_ID.eq(t.id));
    let left = s.count(of(MessageRow::query()).filter(MessageRow::TRASHED.eq(false)))?;
    // The last one takes the conversation with it, and the first one back brings it back.
    let place = match (left, new.trashed) {
        (0, true) if t.place != "spam" => "trash",
        // The server would bring back all its mails if the conversation came back before this one.
        (1.., false) if on_device(s) && s.count(of(MessageRow::query()))? > 1 => return Ok(()),
        (1.., false) if t.place == "trash" => "inbox",
        _ => return Ok(()),
    };
    if t.place != place {
        s.edit(&t.id, |t: &mut T| {
            (t.place, t.placed_for) = (place.into(), t.last_at);
            if on_device(s) {
                // The server gets the new place as a change by the user, see `changed`.
                t.snoozed_until = None;
            }
        })?;
        bin(s, "thread", t.id, place == "trash")?;
    }
    Ok(())
}

/// Whether a mail has files, not counting pictures inside the text.
pub fn has_files(s: &impl Rows, id: Id<MessageRow>) -> Result<bool> {
    let files = s.all(AttachmentRow::query().filter(AttachmentRow::MESSAGE_ID.eq(id)))?;
    if files.is_empty() || files.iter().any(|f| f.content_id.is_none()) {
        return Ok(!files.is_empty());
    }
    let html = s.get::<MessageBodyRow>(&id)?.and_then(|b| b.html).unwrap_or_default().to_lowercase();
    Ok(files.iter().filter_map(|f| f.content_id.as_ref()).any(|c| !html.contains(&format!("cid:{}", c.to_lowercase()))))
}
