//! SMS. The phone brings them in and sends what is waiting; both by its local tables, so it also works after a day without a
//! connection. Others use the methods. What follows from a change is in [`changed`], for both.
use super::{
    DAY, HOUR, MINUTE,
    checks::{color, line, name},
    error, invalid, is_bin, not_found, now, ours, read_token, sender_id, starts_of_words,
    store::{Also, Changes, Rows, delete as remove, save as put},
    threads::{PLACES, on_device},
    token,
};
use crate::mail::{country_of, plain_number, sign_in_code};
use engage_api::*;
use twodb_contract::prelude::*;

type T = SmsThreadRow;
type S = SmsRow;

/// A message that was not sent for a day would be a surprise.
pub const WAITS: i64 = DAY;
/// A phone that began to send says so within this time.
pub const ANSWERS: i64 = 10 * MINUTE;
pub const MOST: usize = 100;
const MOST_TEXT: usize = 20_000;
/// The largest file that comes with a message.
const MOST_BYTES: i64 = 100 << 20;

// ---- Reading ----

/// For `engage.start`: the lines, and how many conversations are unread in each.
pub fn lines(s: &impl Rows) -> Result<(Vec<SmsLineRow>, Vec<Unread>)> {
    let (user, lines) = (s.user()?, s.all(SmsLineRow::query())?);
    let mut unread = vec![];
    for l in &lines {
        let q = T::query()
            .filter(T::OWNER_ID.eq(user))
            .filter(T::PLACE.eq("inbox"))
            .filter(T::LINE_ID.eq(l.id))
            .filter(T::LAST_IN_AT.gt_column(T::SEEN_AT));
        unread.push(Unread { account: None, line: Some(l.id), count: s.count(q)? as u32 });
    }
    Ok((lines, unread))
}
/// Those of the selected spaces.
pub fn shown_lines(s: &impl Rows, wanted: &[Id<SmsLineRow>]) -> Result<Vec<Id<SmsLineRow>>> {
    Ok(s.all(SmsLineRow::query())?.into_iter().map(|l| l.id).filter(|l| wanted.is_empty() || wanted.contains(l)).collect())
}
pub fn threads<R: Rows>(s: &R, r: ListSmsThreads) -> Result<SmsThreadPage> {
    let count = r.count.clamp(1, 200);
    if r.view != "codes" && !PLACES.contains(&&*r.view) {
        return Err(invalid("The view can be inbox, archive, spam, trash or codes."));
    }
    let (user, lines) = (s.user()?, shown_lines(s, &r.lines)?);
    if r.view == "codes" {
        return codes(s, user, &lines, r.after.as_deref(), count as usize);
    }
    let mut q = T::query().filter(T::OWNER_ID.eq(user)).filter(T::LINE_ID.is_in(lines));
    if r.label.is_none() { q = q.filter(T::PLACE.eq(r.view)); }
    if r.label.is_some() {
        // A label covers every place. Select by it first, then use the same descending
        // last_at/ascending id cursor for the first and every following page.
        if let Some((at, id)) = r.after.as_deref().map(read_token::<T>).transpose()? {
            q = q.filter(T::LAST_AT.lt(at).or(T::LAST_AT.eq(at).and(T::ID.gt(id))));
        }
    } else if let Some((at, id)) = r.after.as_deref().map(read_token::<T>).transpose()? {
        q = q.filter(T::LAST_AT.lt(at).or(T::LAST_AT.eq(at).and(T::ID.gt(id))));
    }
    let mut threads = if let Some(label) = r.label {
        let ids = s.all(SmsThreadLabelRow::query().filter(SmsThreadLabelRow::LABEL_ID.eq(label)))?.into_iter().map(|l| l.thread_id).collect::<Vec<_>>();
        s.all(q.filter(T::ID.is_in(ids)).order(T::LAST_AT.desc()).order(T::ID.asc()).limit(count + 1))?
    } else {
        s.all(q.order(T::LAST_AT.desc()).order(T::ID.asc()).limit(count + 1))?
    };
    let more = threads.len() > count as usize;
    threads.truncate(count as usize);
    let next = threads.last().filter(|_| more).map(|t| token(t.last_at, t.id));
    if R::ON_DEVICE {
        // Only the server deletes one that became empty, as it may know messages that did not get here yet.
        let mut some = vec![];
        for t in threads {
            if s.count(S::query().filter(S::THREAD_ID.eq(t.id)))? > 0 {
                some.push(t);
            }
        }
        threads = some;
    }
    let labels = s.all(SmsThreadLabelRow::query().filter(SmsThreadLabelRow::THREAD_ID.is_in(threads.iter().map(|t| t.id))))?;
    Ok(SmsThreadPage { threads, codes: vec![], labels, next })
}
/// Each conversation where its newest code is.
pub fn codes(s: &impl Rows, user: UserId, lines: &[Id<SmsLineRow>], after: Option<&str>, count: usize) -> Result<SmsThreadPage> {
    let mut page = SmsThreadPage { threads: vec![], codes: vec![], labels: vec![], next: None };
    let mut place = after.map(read_token::<S>).transpose()?;
    loop {
        let mut q = S::query().filter(S::OWNER_ID.eq(user)).filter(S::CODE.is_not_null()).filter(S::LINE_ID.is_in(lines.iter().copied()));
        if let Some((at, id)) = place {
            q = q.filter(S::AT.lt(at).or(S::AT.eq(at).and(S::ID.gt(id))));
        }
        let rows = s.all(q.order(S::AT.desc()).order(S::ID.asc()).limit(200))?;
        let ends = rows.len() < 200;
        for m in rows {
            if page.threads.len() == count {
                page.next = page.codes.last().map(|m| token(m.at, m.id));
                return Ok(page);
            }
            place = Some((m.at, m.id));
            let newer = S::query()
                .filter(S::THREAD_ID.eq(m.thread_id))
                .filter(S::CODE.is_not_null())
                .filter(S::AT.gt(m.at).or(S::AT.eq(m.at).and(S::ID.lt(m.id))));
            if s.count(newer)? > 0 {
                continue;
            }
            if let Some(t) = s.get::<T>(&m.thread_id)?.filter(|t| !is_bin(&t.place)) {
                page.threads.push(t);
                page.codes.push(m);
            }
        }
        if ends {
            return Ok(page);
        }
    }
}
pub fn thread(s: &impl Rows, r: GetSmsThread) -> Result<SmsThreadDetails> {
    let user = s.user()?;
    let thread = s.get::<T>(&r.id)?.filter(|t| t.owner_id == user).ok_or_else(not_found)?;
    let labels = s.all(SmsThreadLabelRow::query().filter(SmsThreadLabelRow::THREAD_ID.eq(thread.id)))?;
    Ok(SmsThreadDetails { thread, labels })
}
pub fn get(s: &impl Rows, r: GetSms) -> Result<SmsRow> {
    s.get::<S>(&r.id)?.ok_or_else(not_found)
}
pub fn list(s: &impl Rows, r: ListSms) -> Result<SmsPage> {
    let count = r.count.clamp(1, 500);
    s.get::<T>(&r.thread)?.ok_or_else(not_found)?;
    let mut q = S::query().filter(S::THREAD_ID.eq(r.thread));
    if let Some((at, id)) = r.after.as_deref().map(read_token::<S>).transpose()? {
        q = q.filter(S::AT.lt(at).or(S::AT.eq(at).and(S::ID.gt(id))));
    }
    let mut messages = s.all(q.order(S::AT.desc()).order(S::ID.asc()).limit(count + 1))?;
    let more = messages.len() > count as usize;
    messages.truncate(count as usize);
    let files = s.all(SmsFileRow::query().filter(SmsFileRow::SMS_ID.is_in(messages.iter().map(|m| m.id))))?;
    let next = messages.last().filter(|_| more).map(|m| token(m.at, m.id));
    Ok(SmsPage { messages, files, next })
}
pub fn search(s: &impl Rows, text: &str, count: u32) -> Result<Vec<SmsRow>> {
    if text.trim().is_empty() {
        return Ok(vec![]);
    }
    let lines = shown_lines(s, &[])?;
    let q = S::query().search(starts_of_words(text)).filter(S::LINE_ID.is_in(lines)).order(S::AT.desc()).limit(count);
    let mut all = s.all(q)?;
    let mut bad = vec![];
    for m in &all {
        if s.get::<T>(&m.thread_id)?.is_none_or(|t| is_bin(&t.place)) {
            bad.push(m.id);
        }
    }
    all.retain(|m| !bad.contains(&m.id));
    Ok(all)
}

// ---- Changing ----

pub fn send(s: &impl Changes, r: SendSms) -> Result<SmsRow> {
    let user = s.user()?;
    if r.body.trim().is_empty() {
        return Err(invalid("The message is empty."));
    }
    // The answer to the last try may have got lost.
    if let Some(old) = s.get::<S>(&r.id)? {
        return Ok(old);
    }
    let l: SmsLineRow = s.get(&r.line)?.ok_or_else(not_found)?;
    let country = country_of(&l.number).unwrap_or_default();
    let mut numbers: Vec<_> = r.numbers.iter().map(|n| plain_number(n, &country)).collect();
    numbers.sort();
    numbers.dedup();
    if numbers.is_empty() || numbers.iter().any(|n| !can_answer(n)) {
        return Err(invalid("Enter the number of somebody who gets it."));
    }
    let id = T::id_of(l.id, &numbers);
    if s.get::<T>(&id)?.is_none() {
        s.insert(&T {
            id,
            owner_id: user,
            line_id: l.id,
            numbers: Json(numbers.clone()),
            snippet: String::new(),
            last_at: 0,
            last_in_at: 0,
            place: "inbox".into(),
            placed_for: 0,
            seen_at: 0,
            starred: false,
            muted: false,
        })?;
    }
    s.insert(&S {
        id: r.id,
        owner_id: user,
        line_id: l.id,
        thread_id: id,
        direction: "out".into(),
        number: numbers.join(","),
        body: r.body,
        at: now(),
        state: "queued".into(),
        problem: None,
        code: None,
    })?;
    s.get(&r.id)?.ok_or_else(not_found)
}
/// Also takes back one that is still waiting.
pub fn delete(s: &impl Changes, r: DeleteSms) -> Result<()> {
    remove::<S>(s, r.id)
}
/// Companies send with a name, and nobody can write back to that.
pub fn can_answer(number: &str) -> bool {
    let digits = number.strip_prefix('+').unwrap_or(number);
    (3..=20).contains(&digits.len()) && digits.bytes().all(|b| b.is_ascii_digit())
}
/// Numbers and names of companies can be blocked by those who have a phone here.
pub fn is_sender(s: &impl Rows, address: &str) -> Result<bool> {
    let fits = !address.is_empty() && address.len() <= 100 && !address.contains(|c: char| c == '@' || c.is_control());
    Ok(fits && s.count(SmsLineRow::query().all_spaces())? > 0)
}
pub fn change(s: &impl Changes, r: ChangeSmsThreads) -> Result<()> {
    for label in r.add_labels.iter().chain(&r.remove_labels) {
        if s.get::<LabelRow>(label)?.is_none() { return Err(not_found()); }
    }
    if r.ids.len() > 500 {
        return Err(invalid("Up to 500 conversations at once."));
    }
    for id in &r.ids {
        s.edit(id, |t: &mut T| {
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
        })
        .map_err(ours)?;
        for label in &r.add_labels {
            if s.count(SmsThreadLabelRow::query().filter(SmsThreadLabelRow::THREAD_ID.eq(*id)).filter(SmsThreadLabelRow::LABEL_ID.eq(*label)))? == 0 {
                put(s, SmsThreadLabelRow { thread_id: *id, label_id: *label })?;
            }
        }
        for label in &r.remove_labels {
            if s.get::<SmsThreadLabelRow>(&(*id, *label))?.is_some() {
                s.delete::<SmsThreadLabelRow>(&(*id, *label))?;
            }
        }
    }
    Ok(())
}
pub fn save_line(s: &impl Changes, r: SaveLine) -> Result<()> {
    let new = SmsLineRow { owner_id: s.user()?, ..r.line };
    // Only the phone knows when it was there.
    let seen_at = s.get::<SmsLineRow>(&new.id)?.map_or(new.seen_at, |l| l.seen_at.max(new.seen_at));
    put(s, SmsLineRow { seen_at, ..new })
}

// ---- What a user may change ----

pub fn check_line(_: &impl Rows, _: Option<&SmsLineRow>, new: Option<&SmsLineRow>) -> Result<()> {
    let Some(new) = new else { return Ok(()) };
    name(&new.device, "The device")?;
    for (t, what) in [(&new.phone, "The name of the phone"), (&new.sim, "The name of the SIM"), (&new.number, "The number")] {
        line(t, what)?;
    }
    color(&new.color)
}
pub fn check_thread(s: &impl Rows, old: Option<&T>, new: Option<&T>) -> Result<()> {
    let Some(new) = new else { return Ok(()) };
    if !PLACES.contains(&&*new.place) {
        return Err(invalid("A conversation is in the inbox, archive, spam or trash."));
    }
    if let Some(old) = old {
        return if (old.line_id, &old.numbers) == (new.line_id, &new.numbers) {
            Ok(())
        } else {
            Err(invalid("A conversation stays with its people."))
        };
    }
    let numbers = &new.numbers.0;
    if numbers.is_empty()
        || numbers.len() > MOST
        || numbers.iter().any(|n| n.is_empty() || n.len() > 100 || n.contains([',', '/']))
        || !numbers.is_sorted()
    {
        return Err(invalid("A conversation needs its numbers, in order."));
    }
    if s.get::<SmsLineRow>(&new.line_id)?.is_none() {
        return Err(not_found());
    }
    if new.id == T::id_of(new.line_id, numbers) {
        Ok(())
    } else {
        Err(invalid("The id of a conversation is made from its line and its numbers."))
    }
}
/// Whether a message can go from one state to another. One that was given up is not sent by a phone that comes back later.
pub fn may_become(old: &str, new: &str) -> bool {
    matches!(
        (old, new),
        ("queued", "sending" | "failed")
            | ("sending", "sent" | "delivered" | "failed" | "unsure")
            | ("sent", "delivered" | "failed")
            | ("unsure", "sent" | "delivered" | "failed" | "queued")
            | ("failed", "queued")
    )
}
pub fn check(s: &impl Rows, old: Option<&S>, new: Option<&S>) -> Result<()> {
    let Some(new) = new else { return Ok(()) };
    let states: &[&str] = match &*new.direction {
        "in" => &["received"],
        "out" => &["queued", "sending", "sent", "delivered", "failed", "unsure"],
        _ => return Err(invalid("A message goes in or out.")),
    };
    if !states.contains(&&*new.state) {
        return Err(invalid("This is no state of a message."));
    }
    if let Some(old) = old {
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
    let t: T = s.get(&new.thread_id)?.ok_or_else(not_found)?;
    if t.line_id == new.line_id { Ok(()) } else { Err(invalid("The conversation belongs to another line.")) }
}
pub fn check_file(_: &impl Rows, old: Option<&SmsFileRow>, new: Option<&SmsFileRow>) -> Result<()> {
    match (old, new) {
        (_, None) => Ok(()),
        (None, Some(new)) if new.kind.len() > 200 || !(0..=MOST_BYTES).contains(&new.size) => {
            Err(error("engage.too_large", "The file is too large."))
        }
        (None, Some(_)) => Ok(()),
        // The same: somebody wants to upload its file.
        (Some(old), Some(new)) if old == new => Ok(()),
        _ => Err(invalid("A message cannot be changed.")),
    }
}

// ---- What follows ----

/// With all rows.
pub fn line_changed(s: &impl Changes, old: Option<&SmsLineRow>, new: Option<&SmsLineRow>) -> Result<()> {
    match (old, new) {
        (Some(old), None) => s.also(Also::Clear { what: "line", id: &old.id.to_string() }),
        // A clock that is wrong would show the phone as connected for years.
        (_, Some(new)) if new.seen_at > now() + HOUR => s.edit(&new.id, |l: &mut SmsLineRow| l.seen_at = now()).map(drop),
        _ => Ok(()),
    }
}
pub fn thread_changed(s: &impl Changes, old: Option<&T>, new: Option<&T>) -> Result<()> {
    let mut last_in = new.map_or(0, |n| n.last_in_at);
    if let Some(new) = new.filter(|_| !on_device(s)) {
        // A device may send the times of a message that it deleted before that was ever sent, and they never go back by themselves.
        // Messages that come with the conversation follow after it, and set them again.
        let q = || S::query().filter(S::THREAD_ID.eq(new.id)).order(S::AT.desc());
        let last = s.first(q())?.map_or(0, |m| m.at);
        if last_in > 0 {
            last_in = s.first(q().filter(S::DIRECTION.eq("in")))?.map_or(0, |m| m.at);
        }
        if (new.last_at, new.last_in_at) != (last, last_in) {
            s.edit(&new.id, |t: &mut T| (t.last_at, t.last_in_at) = (last, last_in))?;
        }
    }
    match (old, new) {
        (Some(old), None) => s.also(Also::Clear { what: "sms_thread", id: &old.id.to_string() }),
        // Archived offline while something came in: `placed_for` says what the user had seen.
        (Some(old), Some(new)) if old.place != new.place && new.place == "archive" && last_in > new.placed_for && !new.muted => {
            s.edit(&new.id, |t: &mut T| t.place = "inbox".into()).map(drop)
        }
        _ => Ok(()),
    }
}
pub fn changed(s: &impl Changes, old: Option<&S>, new: Option<&S>) -> Result<()> {
    let Some(new) = new else {
        let Some(old) = old else { return Ok(()) };
        s.also(Also::Bin { what: "sms", id: &old.id.to_string(), is_in: false })?;
        return count(s, old.thread_id);
    };
    if old.is_none_or(|o| o.state != new.state) {
        // Since when the phone is sending it.
        s.also(Also::Bin { what: "sms", id: &new.id.to_string(), is_in: new.state == "sending" })?;
    }
    if old.is_some() {
        if new.state != "failed" && new.state != "unsure" && new.problem.is_some() {
            s.edit(&new.id, |s: &mut S| s.problem = None)?;
        }
        if old.is_some_and(|o| o.state != "queued" && new.state == "queued") {
            // Sent once more, so its day begins now.
            s.edit(&new.id, |s: &mut S| s.at = now())?;
        }
        return count(s, new.thread_id);
    }
    let incoming = new.direction == "in";
    let mut row = new.clone();
    row.code = if incoming { sign_in_code(&new.body) } else { None };
    if row.state == "queued" {
        row.at = row.at.min(now());
    }
    if row != *new {
        s.edit(&new.id, |s: &mut S| *s = row.clone())?;
    }
    let Some(t) = s.get::<T>(&row.thread_id)? else { return Ok(()) };
    let blocked = incoming && s.get(&sender_id(row.owner_id, &row.number))?.is_some_and(|s: SenderRow| s.blocked);
    let newest = row.at >= t.last_at;
    s.edit(&t.id, |t: &mut T| {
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
    let place = s.get::<T>(&t.id)?.map(|t| t.place);
    if incoming && row.at > now() - HOUR && place.as_deref().is_some_and(|p| !is_bin(p)) {
        s.also(Also::SmsCame(&row))?;
    }
    Ok(())
}
pub fn snippet(body: &str) -> String {
    let line = body.split_whitespace().collect::<Vec<_>>().join(" ");
    let line = if line.is_empty() { "Picture".into() } else { line };
    line.chars().take(200).collect()
}
/// What follows from the messages of a conversation. Without any, it goes away.
pub fn count(s: &impl Changes, id: Id<T>) -> Result<()> {
    if s.get::<T>(&id)?.is_none() {
        return Ok(());
    }
    let q = || S::query().filter(S::THREAD_ID.eq(id)).order(S::AT.desc());
    let Some(last) = s.first(q())? else { return s.delete::<T>(&id) };
    let last_in = s.first(q().filter(S::DIRECTION.eq("in")))?.map_or(0, |s| s.at);
    s.edit(&id, |t: &mut T| (t.snippet, t.last_at, t.last_in_at) = (snippet(&last.body), last.at, last_in)).map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn states() {
        assert!(
            may_become("queued", "sending")
                && may_become("sending", "sent")
                && may_become("unsure", "delivered")
                && may_become("failed", "queued")
        );
        assert!(!["sending", "sent", "delivered"].iter().any(|s| may_become("failed", s)));
        assert!(!["queued", "sending"].iter().any(|s| may_become("sent", s) || may_become("delivered", s)));
    }
    #[test]
    fn numbers_and_snippets() {
        assert!(
            can_answer("+919876543210")
                && can_answer("12345")
                && !can_answer("BANK")
                && !can_answer("12")
                && !can_answer("+")
                && !can_answer("")
        );
        assert_eq!((snippet(" a\n b "), snippet(""), snippet(&"x".repeat(300)).len()), ("a b".into(), "Picture".into(), 200));
    }
}
