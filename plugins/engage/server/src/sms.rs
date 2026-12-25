//! SMS. The phone brings them in and sends what is waiting; both by its local tables, so it also works after a day without a
//! connection. The website uses the methods. What follows from a change is in `sms_changed`, for both.
use crate::{Cx, DAY, Engage, HOUR, MINUTE, checks::{color, line, name}, error, invalid, not_found, now, ours, read_token, receive::{bin, is_bin, sender_id}, tables::BinRow, threads::PLACES, token, upkeep::{clear_job, some}};
use engage_api::*;
use engage_core::mail::{country_of, plain_number, sign_in_code};
use twodb_sdk::prelude::*;

type T = SmsThreadRow;
type S = SmsRow;

/// A message that was not sent for a day would be a surprise.
const WAITS: i64 = DAY;
/// A phone that began to send says so within this time.
const ANSWERS: i64 = 10 * MINUTE;
const MOST: usize = 100;
const MOST_TEXT: usize = 20_000;
/// The largest file that comes with a message.
const MOST_BYTES: i64 = 100 << 20;

pub fn register(r: &mut Registrar<Engage>) {
    r.method(threads);
    r.method(list);
    r.method(send);
    r.method(change);
    r.method(async |cx: Cx, r: DeleteSms| cx.db().delete::<S>(r.id).await.map_err(ours));
    r.method(save_line);
    r.check(line_ok);
    r.check(thread_ok);
    r.check(sms_ok);
    r.check(file_ok);
    r.on_change(line_changed);
    r.on_change(thread_changed);
    r.on_change(sms_changed);
}

// ---- Reading ----

/// For `engage.start`: the lines, and how many conversations are unread in each.
pub fn lines(tx: &Tx<Engage>) -> Result<(Vec<SmsLineRow>, Vec<Unread>)> {
    let (user, lines) = (tx.user()?, tx.all(SmsLineRow::query())?);
    let mut unread = vec![];
    for l in &lines {
        let q = T::query().filter(T::OWNER_ID.eq(user)).filter(T::PLACE.eq("inbox")).filter(T::LINE_ID.eq(l.id)).filter(T::LAST_IN_AT.gt_column(T::SEEN_AT));
        unread.push(Unread { account: None, line: Some(l.id), count: tx.count(q)? as u32 });
    }
    Ok((lines, unread))
}
/// Those of the selected spaces.
fn shown_lines(tx: &Tx<Engage>, wanted: &[Id<SmsLineRow>]) -> Result<Vec<Id<SmsLineRow>>> {
    Ok(tx.all(SmsLineRow::query())?.into_iter().map(|l| l.id).filter(|l| wanted.is_empty() || wanted.contains(l)).collect())
}
async fn threads(cx: Cx, r: ListSmsThreads) -> Result<SmsThreadPage> {
    let count = r.count.clamp(1, 200);
    if r.view != "codes" && !PLACES.contains(&&*r.view) {
        return Err(invalid("The view can be inbox, archive, spam, trash or codes."));
    }
    cx.db()
        .tx(move |tx| {
            let (user, lines) = (tx.user()?, shown_lines(tx, &r.lines)?);
            if r.view == "codes" {
                return codes(tx, user, &lines, r.after.as_deref(), count as usize);
            }
            let mut q = T::query().filter(T::OWNER_ID.eq(user)).filter(T::PLACE.eq(r.view)).filter(T::LINE_ID.is_in(lines));
            if let Some((at, id)) = r.after.as_deref().map(read_token::<T>).transpose()? {
                q = q.filter(T::LAST_AT.lt(at).or(T::LAST_AT.eq(at).and(T::ID.gt(id))));
            }
            let mut threads = tx.all(q.order(T::LAST_AT.desc()).order(T::ID.asc()).limit(count + 1))?;
            let more = threads.len() > count as usize;
            threads.truncate(count as usize);
            let next = threads.last().filter(|_| more).map(|t| token(t.last_at, t.id));
            Ok(SmsThreadPage { threads, codes: vec![], next })
        })
        .await
}
/// Each conversation where its newest code is.
fn codes(tx: &Tx<Engage>, user: UserId, lines: &[Id<SmsLineRow>], after: Option<&str>, count: usize) -> Result<SmsThreadPage> {
    let mut page = SmsThreadPage { threads: vec![], codes: vec![], next: None };
    let mut place = after.map(read_token::<S>).transpose()?;
    loop {
        let mut q = S::query().filter(S::OWNER_ID.eq(user)).filter(S::CODE.is_not_null()).filter(S::LINE_ID.is_in(lines.iter().copied()));
        if let Some((at, id)) = place {
            q = q.filter(S::AT.lt(at).or(S::AT.eq(at).and(S::ID.gt(id))));
        }
        let rows = tx.all(q.order(S::AT.desc()).order(S::ID.asc()).limit(200))?;
        let ends = rows.len() < 200;
        for s in rows {
            if page.threads.len() == count {
                page.next = page.codes.last().map(|s| token(s.at, s.id));
                return Ok(page);
            }
            place = Some((s.at, s.id));
            let newer = S::query().filter(S::THREAD_ID.eq(s.thread_id)).filter(S::CODE.is_not_null()).filter(S::AT.gt(s.at).or(S::AT.eq(s.at).and(S::ID.lt(s.id))));
            if tx.count(newer)? > 0 {
                continue;
            }
            if let Some(t) = tx.get::<T>(&s.thread_id)?.filter(|t| !is_bin(&t.place)) {
                page.threads.push(t);
                page.codes.push(s);
            }
        }
        if ends {
            return Ok(page);
        }
    }
}
async fn list(cx: Cx, r: ListSms) -> Result<SmsPage> {
    let count = r.count.clamp(1, 500);
    cx.db()
        .tx(move |tx| {
            tx.get::<T>(&r.thread)?.ok_or_else(not_found)?;
            let mut q = S::query().filter(S::THREAD_ID.eq(r.thread));
            if let Some((at, id)) = r.after.as_deref().map(read_token::<S>).transpose()? {
                q = q.filter(S::AT.lt(at).or(S::AT.eq(at).and(S::ID.gt(id))));
            }
            let mut messages = tx.all(q.order(S::AT.desc()).order(S::ID.asc()).limit(count + 1))?;
            let more = messages.len() > count as usize;
            messages.truncate(count as usize);
            let files = tx.all(SmsFileRow::query().filter(SmsFileRow::SMS_ID.is_in(messages.iter().map(|m| m.id))))?;
            let next = messages.last().filter(|_| more).map(|m| token(m.at, m.id));
            Ok(SmsPage { messages, files, next })
        })
        .await
}
pub fn search(tx: &Tx<Engage>, text: &str, count: u32) -> Result<Vec<SmsRow>> {
    if text.trim().is_empty() {
        return Ok(vec![]);
    }
    let lines = shown_lines(tx, &[])?;
    let q = S::query().search(crate::events::starts_of_words(text)).filter(S::LINE_ID.is_in(lines)).order(S::AT.desc()).limit(count);
    let mut all = tx.all(q)?;
    let mut bad = vec![];
    for s in &all {
        if tx.get::<T>(&s.thread_id)?.is_none_or(|t| is_bin(&t.place)) {
            bad.push(s.id);
        }
    }
    all.retain(|s| !bad.contains(&s.id));
    Ok(all)
}

// ---- Changing ----

async fn send(cx: Cx, r: SendSms) -> Result<SmsRow> {
    let user = cx.user()?;
    if r.body.trim().is_empty() {
        return Err(invalid("The message is empty."));
    }
    cx.db()
        .tx(move |tx| {
            // The answer to the last try may have got lost.
            if let Some(old) = tx.get::<S>(&r.id)? {
                return Ok(old);
            }
            let l: SmsLineRow = tx.get(&r.line)?.ok_or_else(not_found)?;
            let country = country_of(&l.number).unwrap_or_default();
            let mut numbers: Vec<_> = r.numbers.iter().map(|n| plain_number(n, &country)).collect();
            numbers.sort();
            numbers.dedup();
            if numbers.is_empty() || numbers.iter().any(|n| !can_answer(n)) {
                return Err(invalid("Enter the number of somebody who gets it."));
            }
            let id = T::id_of(l.id, &numbers);
            if tx.get::<T>(&id)?.is_none() {
                tx.insert(&T {
                    id, owner_id: user, line_id: l.id, numbers: Json(numbers.clone()), snippet: String::new(), last_at: 0, last_in_at: 0, place: "inbox".into(), placed_for: 0, seen_at: 0, starred: false, muted: false,
                })?;
            }
            tx.insert(&S {
                id: r.id, owner_id: user, line_id: l.id, thread_id: id, direction: "out".into(), number: numbers.join(","), body: r.body, at: now(), state: "queued".into(), problem: None, code: None,
            })?;
            tx.get(&r.id)?.ok_or_else(not_found)
        })
        .await
}
/// Companies send with a name, and nobody can write back to that.
fn can_answer(number: &str) -> bool {
    let digits = number.strip_prefix('+').unwrap_or(number);
    (3..=20).contains(&digits.len()) && digits.bytes().all(|b| b.is_ascii_digit())
}
/// Numbers and names of companies can be blocked by those who have a phone here.
pub fn is_sender(tx: &Tx<Engage>, address: &str) -> Result<bool> {
    let fits = !address.is_empty() && address.len() <= 100 && !address.contains(|c: char| c == '@' || c.is_control());
    Ok(fits && tx.count(SmsLineRow::query().all_spaces())? > 0)
}
async fn change(cx: Cx, r: ChangeSmsThreads) -> Result<()> {
    if r.ids.len() > 500 {
        return Err(invalid("Up to 500 conversations at once."));
    }
    cx.db()
        .tx(move |tx| {
            for id in &r.ids {
                tx.edit(id, |t: &mut T| {
                    if let Some(p) = &r.place {
                        (t.place, t.placed_for) = (p.clone(), t.last_at);
                    }
                    t.seen_at = match r.read {
                        Some(true) => t.seen_at.max(t.last_at).max(t.last_in_at),
                        Some(false) => t.seen_at.min(t.last_in_at - 1),
                        None => t.seen_at,
                    };
                    t.starred = r.starred.unwrap_or(t.starred);
                    t.muted = r.muted.unwrap_or(t.muted);
                })?;
            }
            Ok(())
        })
        .await
        .map_err(ours)
}
async fn save_line(cx: Cx, r: SaveLine) -> Result<()> {
    let new = SmsLineRow { owner_id: cx.user()?, ..r.line };
    cx.db()
        .tx(move |tx| match tx.get::<SmsLineRow>(&new.id)? {
            // Only the phone knows when it was there.
            Some(_) => tx.edit(&new.id.clone(), |l: &mut SmsLineRow| *l = SmsLineRow { seen_at: new.seen_at.max(l.seen_at), ..new }).map(drop),
            None => tx.insert(&new),
        })
        .await
}

// ---- What a user may change ----

fn line_ok(_: &Tx<Engage>, c: &Change<SmsLineRow>) -> Result<()> {
    let Some(new) = &c.new else { return Ok(()) };
    name(&new.device, "The device")?;
    for (t, what) in [(&new.phone, "The name of the phone"), (&new.sim, "The name of the SIM"), (&new.number, "The number")] {
        line(t, what)?;
    }
    color(&new.color)
}
fn thread_ok(tx: &Tx<Engage>, c: &Change<T>) -> Result<()> {
    let Some(new) = &c.new else { return Ok(()) };
    if !PLACES.contains(&&*new.place) {
        return Err(invalid("A conversation is in the inbox, archive, spam or trash."));
    }
    if let Some(old) = &c.old {
        return if (old.line_id, &old.numbers) == (new.line_id, &new.numbers) { Ok(()) } else { Err(invalid("A conversation stays with its people.")) };
    }
    let numbers = &new.numbers.0;
    if numbers.is_empty() || numbers.len() > MOST || numbers.iter().any(|n| n.is_empty() || n.len() > 100 || n.contains([',', '/'])) || !numbers.is_sorted() {
        return Err(invalid("A conversation needs its numbers, in order."));
    }
    if tx.get::<SmsLineRow>(&new.line_id)?.is_none() {
        return Err(not_found());
    }
    if new.id == T::id_of(new.line_id, numbers) { Ok(()) } else { Err(invalid("The id of a conversation is made from its line and its numbers.")) }
}
/// Whether a message can go from one state to another. One that was given up is not sent by a phone that comes back later.
fn may_become(old: &str, new: &str) -> bool {
    matches!(
        (old, new),
        ("queued", "sending" | "failed") | ("sending", "sent" | "delivered" | "failed" | "unsure") | ("sent", "delivered" | "failed") | ("unsure", "sent" | "delivered" | "failed" | "queued") | ("failed", "queued")
    )
}
fn sms_ok(tx: &Tx<Engage>, c: &Change<S>) -> Result<()> {
    let Some(new) = &c.new else { return Ok(()) };
    let states: &[&str] = match &*new.direction {
        "in" => &["received"],
        "out" => &["queued", "sending", "sent", "delivered", "failed", "unsure"],
        _ => return Err(invalid("A message goes in or out.")),
    };
    if !states.contains(&&*new.state) {
        return Err(invalid("This is no state of a message."));
    }
    if let Some(old) = &c.old {
        if old.state != new.state && !may_become(&old.state, &new.state) {
            return Err(error("engage.invalid", "This message was given up, or sent already."));
        }
        let theirs = S { state: old.state.clone(), problem: old.problem.clone(), at: old.at, code: old.code.clone(), ..new.clone() };
        return if theirs == *old { Ok(()) } else { Err(invalid("A message cannot be changed.")) };
    }
    if new.body.len() > MOST_TEXT {
        return Err(error("engage.too_large", "The message is too long."));
    }
    if new.at <= 0 || new.number.is_empty() || new.number.len() > 3000 {
        return Err(invalid("A message needs its time and its number."));
    }
    let t: T = tx.get(&new.thread_id)?.ok_or_else(not_found)?;
    if t.line_id == new.line_id { Ok(()) } else { Err(invalid("The conversation belongs to another line.")) }
}
fn file_ok(_: &Tx<Engage>, c: &Change<SmsFileRow>) -> Result<()> {
    match (&c.old, &c.new) {
        (_, None) => Ok(()),
        (None, Some(new)) if new.kind.len() > 200 || !(0..=MOST_BYTES).contains(&new.size) => Err(error("engage.too_large", "The file is too large.")),
        (None, Some(_)) => Ok(()),
        // The same: somebody wants to upload its file.
        (Some(old), Some(new)) if old == new => Ok(()),
        _ => Err(invalid("A message cannot be changed.")),
    }
}

// ---- What follows ----

/// With all rows.
fn line_changed(tx: &Tx<Engage>, c: &Change<SmsLineRow>) -> Result<()> {
    match (&c.old, &c.new) {
        (Some(old), None) => tx.enqueue(clear_job("line", old.id)),
        // A clock that is wrong would show the phone as connected for years.
        (_, Some(new)) if new.seen_at > now() + HOUR => tx.edit(&new.id, |l: &mut SmsLineRow| l.seen_at = now()).map(drop),
        _ => Ok(()),
    }
}
fn thread_changed(tx: &Tx<Engage>, c: &Change<T>) -> Result<()> {
    match (&c.old, &c.new) {
        (Some(old), None) => tx.enqueue(clear_job("sms_thread", old.id)),
        // Archived offline while something came in: `placed_for` says what the user had seen.
        (Some(old), Some(new)) if old.place != new.place && new.place == "archive" && new.last_in_at > new.placed_for && !new.muted => {
            tx.edit(&new.id, |t: &mut T| t.place = "inbox".into()).map(drop)
        }
        _ => Ok(()),
    }
}
fn sms_changed(tx: &Tx<Engage>, c: &Change<S>) -> Result<()> {
    let Some(new) = &c.new else {
        let Some(old) = &c.old else { return Ok(()) };
        bin(tx, "sms", old.id, false)?;
        return count(tx, old.thread_id);
    };
    if c.old.as_ref().is_none_or(|o| o.state != new.state) {
        // Since when the phone is sending it.
        bin(tx, "sms", new.id, new.state == "sending")?;
    }
    if c.old.is_some() {
        if new.state != "failed" && new.state != "unsure" && new.problem.is_some() {
            tx.edit(&new.id, |s: &mut S| s.problem = None)?;
        }
        if c.old.as_ref().is_some_and(|o| o.state != "queued" && new.state == "queued") {
            // Sent once more, so its day begins now.
            tx.edit(&new.id, |s: &mut S| s.at = now())?;
        }
        return count(tx, new.thread_id);
    }
    let incoming = new.direction == "in";
    let mut row = new.clone();
    row.code = if incoming { sign_in_code(&new.body) } else { None };
    if row.state == "queued" {
        row.at = row.at.min(now());
    }
    if row != *new {
        tx.edit(&new.id, |s: &mut S| *s = row.clone())?;
    }
    let Some(t) = tx.get::<T>(&row.thread_id)? else { return Ok(()) };
    let blocked = incoming && tx.get(&sender_id(row.owner_id, &row.number))?.is_some_and(|s: SenderRow| s.blocked);
    let newest = row.at >= t.last_at;
    tx.edit(&t.id, |t: &mut T| {
        if newest || t.snippet.is_empty() {
            t.snippet = snippet(&row.body);
        }
        t.last_at = t.last_at.max(row.at);
        if incoming {
            t.last_in_at = t.last_in_at.max(row.at);
            t.place = match &*t.place {
                "spam" => "spam",
                _ if blocked => "spam",
                "archive" | "trash" if row.at > t.placed_for && !t.muted => "inbox",
                p => p,
            }
            .to_string();
        }
    })?;
    // Not for old ones that a new phone brings.
    let place = tx.get::<T>(&t.id)?.map(|t| t.place);
    if incoming && row.at > now() - HOUR && place.as_deref().is_some_and(|p| !is_bin(p)) {
        tx.emit_about(SmsReceived { sms: row.id }, &row)?;
    }
    Ok(())
}
fn snippet(body: &str) -> String {
    let line = body.split_whitespace().collect::<Vec<_>>().join(" ");
    let line = if line.is_empty() { "Picture".into() } else { line };
    line.chars().take(200).collect()
}
/// What follows from the messages of a conversation. Without any, it goes away.
fn count(tx: &Tx<Engage>, id: Id<T>) -> Result<()> {
    if tx.get::<T>(&id)?.is_none() {
        return Ok(());
    }
    let q = || S::query().filter(S::THREAD_ID.eq(id)).order(S::AT.desc());
    let Some(last) = tx.first(q())? else { return tx.delete::<T>(&id) };
    let last_in = tx.first(q().filter(S::DIRECTION.eq("in")))?.map_or(0, |s| s.at);
    tx.edit(&id, |t: &mut T| (t.snippet, t.last_at, t.last_in_at) = (snippet(&last.body), last.at, last_in)).map(drop)
}

/// Every minute: what the phone did not send in time.
pub fn check(tx: &Tx<Engage>) -> Result<()> {
    for s in tx.all(S::query().filter(S::STATE.eq("queued")).filter(S::AT.lt(now() - WAITS)))? {
        tx.edit(&s.id, |s: &mut S| (s.state, s.problem) = ("failed".into(), Some("The phone was not connected for a day.".into())))?;
    }
    for b in tx.all(BinRow::query().filter(BinRow::WHAT.eq("sms")).filter(BinRow::SINCE.lt(now() - ANSWERS)))? {
        let id: Id<S> = b.id.parse().map_err(|_| Error::internal("a wrong id"))?;
        if tx.get::<S>(&id)?.is_some_and(|s| s.state == "sending") {
            tx.edit(&id, |s: &mut S| (s.state, s.problem) = ("unsure".into(), Some("The phone did not say whether it was sent.".into())))?;
        }
        bin(tx, "sms", id, false)?;
    }
    Ok(())
}
/// After a conversation was deleted. Says whether there may be more.
pub fn clear_thread(tx: &Tx<Engage>, id: Id<T>) -> Result<bool> {
    if tx.get::<T>(&id)?.is_some() {
        // Something came in meanwhile.
        return Ok(false);
    }
    some(tx, S::query().filter(S::THREAD_ID.eq(id)), |tx, s| tx.delete::<S>(&s.id))
}
pub fn clear_line(tx: &Tx<Engage>, id: Id<SmsLineRow>) -> Result<bool> {
    if tx.get::<SmsLineRow>(&id)?.is_some() {
        return Ok(false);
    }
    let Some(t) = tx.first(T::query().filter(T::LINE_ID.eq(id)))? else { return Ok(false) };
    if !some(tx, S::query().filter(S::THREAD_ID.eq(t.id)), |tx, s| tx.delete::<S>(&s.id))? {
        tx.delete::<T>(&t.id)?;
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn states() {
        assert!(may_become("queued", "sending") && may_become("sending", "sent") && may_become("unsure", "delivered") && may_become("failed", "queued"));
        assert!(!["sending", "sent", "delivered"].iter().any(|s| may_become("failed", s)));
        assert!(!["queued", "sending"].iter().any(|s| may_become("sent", s) || may_become("delivered", s)));
    }
    #[test]
    fn numbers_and_snippets() {
        assert!(can_answer("+919876543210") && can_answer("12345") && !can_answer("BANK") && !can_answer("12") && !can_answer("+") && !can_answer(""));
        assert_eq!((snippet(" a\n b "), snippet(""), snippet(&"x".repeat(300)).len()), ("a b".into(), "Picture".into(), 200));
    }
}
