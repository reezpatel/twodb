//! Invitations, also from and to people without TwoDB. For the calendars of a provider it is the provider who sends the mails.
//! Otherwise they go out as drafts, like all mail, with the part for calendar programs in `draft_invite`.
use crate::{Cx, Engage, outbox, store::Store, tables::{DraftInviteRow, InviteRow}};
use engage_core::rules::{calendars::{account_calendar, new_member}, events::{self, children, me_in, one_of, to_calendar}, invalid, not_found, now, ours, own_addresses, plain, preference_id, to_core};
use engage_api::*;
use engage_core::{calendar::{self as core, Invitation, Method}, mail};
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Engage>) {
    r.method(answer);
}

// ---- Telling others ----

fn accounts(tx: &Tx<Engage>, user: UserId) -> Result<Vec<AccountRow>> {
    let all = tx.all(AccountRow::query().all_spaces().filter(AccountRow::OWNER_ID.eq(user)).order(AccountRow::CREATED_AT.asc()))?;
    Ok(all.into_iter().filter(|a| a.state != "removing").collect())
}
/// From which account a mail with this address goes out.
fn sends_as(tx: &Tx<Engage>, user: UserId, address: &str) -> Result<Option<(AccountRow, Option<Id<IdentityRow>>)>> {
    let address = plain(address);
    let all = accounts(tx, user)?;
    if let Some(a) = all.iter().find(|a| plain(&a.address) == address) {
        return Ok(Some((a.clone(), None)));
    }
    for a in all {
        if let Some(i) = tx.all(IdentityRow::query().filter(IdentityRow::ACCOUNT_ID.eq(a.id)))?.into_iter().find(|i| plain(&i.address) == address) {
            return Ok(Some((a, Some(i.id))));
        }
    }
    Ok(None)
}
/// The account that invites if the user did not say it.
fn usual_account(tx: &Tx<Engage>, user: UserId) -> Result<Option<AccountRow>> {
    let wanted = tx.get(&preference_id(user))?.and_then(|p: PreferenceRow| p.default_account);
    let all = accounts(tx, user)?;
    Ok(all.iter().find(|a| Some(a.id) == wanted).or(all.first()).cloned())
}

/// Writes a mail that is sent at once.
fn send(tx: &Tx<Engage>, user: UserId, from: &(AccountRow, Option<Id<IdentityRow>>), to: Vec<Person>, subject: String, text: &str, method: Method, ics: String) -> Result<()> {
    let id = Id::new();
    // Before the draft, as that one starts the sending.
    tx.insert(&DraftInviteRow { id, method: method.as_str().into(), text: ics })?;
    tx.insert(&DraftRow {
        id, owner_id: user, account_id: from.0.id, identity_id: from.1, about: None, kind: "new".into(), recipients: Json(to), cc: Json(vec![]), bcc: Json(vec![]),
        subject: subject.chars().take(900).collect(), html: mail::from_text(text), state: "queued".into(), send_at: Some(now()), problem: None, edited_at: now(),
    })
}
/// What people without a calendar program can read.
fn in_words(e: &EventRow, first: &str) -> String {
    let mut lines = vec![first.to_string(), String::new(), format!("When: {}", core::when(&to_calendar(e)))];
    if e.repeats.is_some() {
        lines.push("It repeats.".into());
    }
    if !e.location.is_empty() {
        lines.push(format!("Where: {}", e.location));
    }
    lines.extend(e.link.iter().map(|l| format!("Link: {l}")));
    if !e.description.trim().is_empty() {
        lines.extend([String::new(), e.description.trim().chars().take(20_000).collect()]);
    }
    lines.join("\n")
}
fn title(e: &EventRow) -> &str {
    if e.title.trim().is_empty() { "Without a title" } else { e.title.trim() }
}
fn head(method: Method, at: i64) -> core::Head {
    core::Head { method, name: String::new(), sequence: core::sequence(at), at }
}
/// Without the user, who knows it already.
fn others(e: &EventRow, mine: &[String]) -> Vec<Person> {
    let mut all: Vec<Person> = vec![];
    for g in &e.guests.0 {
        let address = plain(&g.person.address);
        if !mine.contains(&address) && !all.iter().any(|p| plain(&p.address) == address) {
            all.push(g.person.clone());
        }
    }
    all
}

/// After an event was saved: a mail to the guests, and to those who are not invited any more.
pub fn tell(tx: &Tx<Engage>, user: UserId, old: Option<&EventRow>, new: &EventRow) -> Result<()> {
    if outbox::account_of(tx, new.calendar_id)?.is_some() {
        return outbox::tell(tx, new);
    }
    let before = old.map(|o| &o.guests.0[..]).unwrap_or_default();
    if new.guests.0.is_empty() && before.is_empty() {
        return Ok(());
    }
    let mut new = new.clone();
    let from = match &new.organizer.0 {
        Some(o) => match sends_as(tx, user, &o.address)? {
            Some(from) => from,
            // Somebody else invites. Nobody can speak for them.
            None => return Ok(()),
        },
        None => {
            let a = usual_account(tx, user)?.ok_or_else(|| invalid("To invite somebody, connect a mail account first."))?;
            let me = Person { name: a.name.clone(), address: a.address.clone() };
            new = tx.edit(&new.id, |e: &mut EventRow| e.organizer = Json(Some(me)))?;
            (a, None)
        }
    };
    let mine = own_addresses(&Store(tx), &from.0)?;
    let now_there = others(&new, &mine);
    let at = now().max(new.edited_at);
    if !now_there.is_empty() {
        let mut all = vec![to_calendar(&new)];
        if new.repeats.is_some() {
            all.extend(children(&Store(tx), new.id)?.iter().map(to_calendar));
        }
        let changed = old.is_some_and(|o| !others(o, &mine).is_empty());
        let (what, first) = if changed { ("Changed", "An event you are invited to was changed") } else { ("Invitation", "You are invited to an event") };
        let words = in_words(&new, &format!("{first}: {}", title(&new)));
        send(tx, user, &from, now_there.clone(), format!("{what}: {}", title(&new)), &words, Method::Request, core::write(&all, &head(Method::Request, at)))?;
    }
    if let Some(old) = old {
        let gone: Vec<_> = others(old, &mine).into_iter().filter(|p| !now_there.iter().any(|n| plain(&n.address) == plain(&p.address))).collect();
        if !gone.is_empty() {
            let of = EventRow { guests: Json(old.guests.0.iter().filter(|g| gone.contains(&g.person)).cloned().collect()), state: "cancelled".into(), organizer: new.organizer.clone(), ..new.clone() };
            not_any_more(tx, user, &from, gone, &of)?;
        }
    }
    Ok(())
}
fn not_any_more(tx: &Tx<Engage>, user: UserId, from: &(AccountRow, Option<Id<IdentityRow>>), to: Vec<Person>, e: &EventRow) -> Result<()> {
    let ics = core::write(&[core::Event { state: "cancelled".into(), ..to_calendar(e) }], &head(Method::Cancel, now().max(e.edited_at + 60_000)));
    send(tx, user, from, to, format!("Cancelled: {}", title(e)), &in_words(e, &format!("This event does not take place, or you are not invited any more: {}", title(e))), Method::Cancel, ics)
}
/// After an event was deleted. A guest who deletes it does not come.
pub fn call_off(tx: &Tx<Engage>, user: UserId, old: &EventRow) -> Result<()> {
    if outbox::account_of(tx, old.calendar_id)?.is_some() {
        return outbox::tell(tx, old);
    }
    let Some(organizer) = &old.organizer.0 else { return Ok(()) };
    if old.state == "cancelled" {
        return Ok(());
    }
    if let Some(from) = sends_as(tx, user, &organizer.address)? {
        let to = others(old, &own_addresses(&Store(tx), &from.0)?);
        return if to.is_empty() { Ok(()) } else { not_any_more(tx, user, &from, to, old) };
    }
    match me_in(&Store(tx), user, old)? {
        Some(me) if !events::declined(old, &[plain(&me.address)]) => reply(tx, user, old, &me, &Answer::No, None),
        _ => Ok(()),
    }
}

/// Of one sender, or of all.
fn newest(tx: &Tx<Engage>, user: UserId, uid: &str, sender: Option<&str>) -> Result<Option<InviteRow>> {
    let mut q = InviteRow::query().filter(InviteRow::OWNER_ID.eq(user)).filter(InviteRow::UID.eq(uid));
    if let Some(s) = sender {
        q = q.filter(InviteRow::SENDER.eq(plain(s)));
    }
    tx.first(q.order(InviteRow::SEQUENCE.desc()).order(InviteRow::AT.desc()))
}
fn reply(tx: &Tx<Engage>, user: UserId, e: &EventRow, me: &Person, answer: &Answer, note: Option<&str>) -> Result<()> {
    let Some(to) = e.organizer.0.clone().filter(|o| engage_core::rules::is_address(&o.address)) else { return Err(invalid("It is not known who invited you.")) };
    let from = sends_as(tx, user, &me.address)?.ok_or_else(not_found)?;
    let sequence = newest(tx, user, &e.uid, None)?.map_or(0, |i| i.sequence.clamp(0, i32::MAX.into()) as u32);
    let ics = core::reply(&to_calendar(e), &to_core(me), events::answer_to(answer), note, sequence, now());
    let (word, says) = match answer {
        Answer::Yes => ("Accepted", "comes"),
        Answer::No => ("Declined", "does not come"),
        Answer::Maybe => ("Maybe", "may come"),
        Answer::Waiting => return Err(invalid("Answer with yes, no or maybe.")),
    };
    let name = if from.0.name.trim().is_empty() { &me.address } else { &from.0.name };
    let mut words = in_words(&EventRow { description: String::new(), ..e.clone() }, &format!("{name} {says}: {}", title(e)));
    if let Some(n) = note.map(str::trim).filter(|n| !n.is_empty()) {
        words += &format!("\n\n{n}");
    }
    send(tx, user, &from, vec![to], format!("{word}: {}", title(e)), &words, Method::Reply, ics)
}

async fn answer(cx: Cx, r: AnswerInvite) -> Result<()> {
    let user = cx.user()?;
    if r.note.as_ref().is_some_and(|n| n.len() > 10_000) {
        return Err(invalid("The note is too long."));
    }
    cx.db()
        .tx(move |tx| {
            let old: EventRow = tx.get(&r.id)?.ok_or_else(not_found)?;
            if old.state == "cancelled" {
                return Err(invalid("This event does not take place."));
            }
            let me = me_in(&Store(tx), user, &old)?.ok_or_else(|| invalid("You are not invited to this event."))?;
            if matches!(r.answer, Answer::Waiting) {
                return Err(invalid("Answer with yes, no or maybe."));
            }
            let set = |e: &EventRow| Json(e.guests.0.iter().cloned().map(|g| if plain(&g.person.address) == plain(&me.address) { Guest { answer: r.answer.clone(), ..g } } else { g }).collect::<Vec<_>>());
            let new = tx.edit(&old.id, |e: &mut EventRow| (e.guests, e.edited_at) = (set(e), now()))?;
            if outbox::account_of(tx, new.calendar_id)?.is_some() {
                return outbox::tell(tx, &new);
            }
            // Days that were changed have guests of their own.
            for c in children(&Store(tx), old.id)? {
                tx.edit(&c.id, |e: &mut EventRow| (e.guests, e.edited_at) = (set(e), now()))?;
            }
            reply(tx, user, &new, &me, &r.answer, r.note.as_deref())
        })
        .await
        .map_err(ours)
}

// ---- What comes by mail ----

/// The event with this uid that the user has, best in a calendar of this account.
fn known(tx: &Tx<Engage>, a: &AccountRow, uid: &str) -> Result<Option<EventRow>> {
    let mut found = None;
    for e in tx.all(EventRow::query().filter(EventRow::UID.eq(uid)).filter(EventRow::SERIES_ID.is_null()))? {
        if tx.get::<CalendarMemberRow>(&(e.calendar_id, a.owner_id))?.is_none() {
            continue;
        }
        if outbox::account_of(tx, e.calendar_id)? == Some(a.id) {
            return Ok(Some(e));
        }
        found.get_or_insert(e);
    }
    Ok(found)
}
/// Nobody but the user sees it: the usual one, or any other, or a new one.
fn private_calendar(tx: &Tx<Engage>, a: &AccountRow) -> Result<Id<CalendarRow>> {
    let preference = tx.get(&preference_id(a.owner_id))?;
    let (wanted, time_zone) = preference.map_or((None, "UTC".into()), |p: PreferenceRow| (p.default_calendar, p.time_zone));
    let own = CalendarRow::query().all_spaces().filter(CalendarRow::OWNER_ID.eq(a.owner_id)).filter(CalendarRow::ACCOUNT_ID.is_null());
    let mut all = tx.all(own.filter(CalendarRow::READ_ONLY.eq(false)).filter(CalendarRow::FOR_EVERYBODY.eq(false)).order(CalendarRow::ID.asc()))?;
    all.sort_by_key(|c| Some(c.id) != wanted);
    for c in all {
        if tx.count(CalendarMemberRow::query().filter(CalendarMemberRow::CALENDAR_ID.eq(c.id)))? == 1 {
            return Ok(c.id);
        }
    }
    let c = CalendarRow { read_only: false, account_id: None, ..account_calendar(a, "Invitations".into(), a.color.clone(), time_zone) };
    tx.insert_in(&c, &tx.spaces_of::<AccountRow>(&a.id)?)?;
    tx.insert(&new_member(c.id, a.owner_id))?;
    Ok(c.id)
}

/// With all rows, for a mail that came in. Gives the event it is about, if the user has it.
pub fn received(tx: &Tx<Engage>, a: &AccountRow, message: Id<MessageRow>, sender: &str, at: i64, i: &Invitation) -> Result<Option<Id<EventRow>>> {
    let Some(first) = i.events.first() else { return Ok(None) };
    let there = known(tx, a, &first.uid)?;
    match i.method {
        Method::Reply => {
            if let Some(e) = there {
                answered(tx, a, &e, sender, i)?;
            }
            return Ok(None);
        }
        Method::Request | Method::Cancel => {}
        Method::Publish | Method::Other => return Ok(None),
    }
    let mine = own_addresses(&Store(tx), a)?;
    let organizer = first.organizer.as_ref().map(|o| plain(&o.address));
    // The user invited, and this is a copy.
    if organizer.as_ref().is_some_and(|o| mine.contains(o)) {
        return Ok(None);
    }
    let last = newest(tx, a.owner_id, &first.uid, Some(sender))?;
    if last.is_none()
        && let Some(e) = &there
        && newest(tx, a.owner_id, &first.uid, None)?.is_some()
    {
        // Only who has invited can change it. This one must not even be remembered.
        return Ok(Some(e.id));
    }
    tx.insert(&InviteRow { id: message, owner_id: a.owner_id, account_id: a.id, uid: first.uid.clone(), sender: plain(sender), sequence: i.sequence.into(), at })?;
    let sequence = i64::from(i.sequence);
    let newer = last.as_ref().is_none_or(|l| (sequence, at) > (l.sequence, l.at));
    if let Some(e) = &there {
        // Google does it by itself. And one that the user has made is not for others to change.
        if outbox::account_of(tx, e.calendar_id)?.is_none() && last.is_some() && newer {
            take(tx, a, &mine, e.calendar_id, Some(e), i)?;
        }
        return Ok(Some(e.id));
    }
    let deleted_here = last.is_some() && !newer;
    let by_google = a.calendars && a.calendars_problem.is_none();
    if matches!(i.method, Method::Cancel) || by_google || deleted_here || last.is_some_and(|l| l.sequence >= sequence) {
        return Ok(None);
    }
    let calendar = private_calendar(tx, a)?;
    take(tx, a, &mine, calendar, None, i)
}
/// Writes the invitation into a calendar of TwoDB.
fn take(tx: &Tx<Engage>, a: &AccountRow, mine: &[String], calendar: Id<CalendarRow>, old: Option<&EventRow>, i: &Invitation) -> Result<Option<Id<EventRow>>> {
    let cancelled = matches!(i.method, Method::Cancel);
    let mut series = old.cloned();
    for e in &i.events {
        // One day of a series that is not here stands for itself.
        let of = series.as_ref().filter(|_| e.series_id.is_some());
        let part = of.zip(e.instead_of).filter(|(s, _)| s.repeats.is_some());
        let id = match part {
            Some((s, at)) => EventRow::occurrence_id(s.id, at),
            None => series.as_ref().map_or(Id::new(), |s| s.id),
        };
        let was: Option<EventRow> = tx.get(&id)?;
        if cancelled {
            match (&was, part) {
                (Some(_), _) => drop(tx.edit(&id, |e: &mut EventRow| (e.state, e.edited_at) = ("cancelled".into(), now()))?),
                (None, Some((s, at))) => tx.insert(&EventRow { state: "cancelled".into(), ..one_of(s, at) })?,
                (None, None) => {}
            }
            continue;
        }
        let mut row = events::from_calendar(e.clone(), id, calendar, part.map(|p| p.0.id));
        if part.is_none() {
            row.instead_of = None;
        }
        row.reminders = Json(None);
        let Some(mut row) = events::fitting(row) else { continue };
        let me = |g: &Guest| mine.contains(&plain(&g.person.address));
        if !row.guests.0.iter().any(me) {
            // It came over a list, or was forwarded.
            row.guests.0.push(Guest { person: Person { name: a.name.clone(), address: a.address.clone() }, answer: Answer::Waiting, optional: false });
        }
        if let Some(was) = &was {
            row.reminders = was.reminders.clone();
            let same = (was.starts_at, was.ends_at, &was.repeats) == (row.starts_at, row.ends_at, &row.repeats);
            if let Some(answer) = was.guests.0.iter().find(|g| me(g)).map(|g| g.answer.clone()).filter(|_| same) {
                row.guests.0.iter_mut().filter(|g| me(g)).for_each(|g| g.answer = answer.clone());
            }
            tx.edit(&id, |e: &mut EventRow| *e = row.clone())?;
            if part.is_none() && !same {
                // The organizer sends the days again that are still different.
                for c in children(&Store(tx), id)? {
                    events::remove_child(&Store(tx), &c)?;
                }
            }
        } else {
            tx.insert(&row)?;
        }
        if part.is_none() {
            series = Some(row);
        }
    }
    Ok(series.map(|s| s.id))
}
/// A guest has answered. Only for themselves.
fn answered(tx: &Tx<Engage>, a: &AccountRow, e: &EventRow, sender: &str, i: &Invitation) -> Result<()> {
    let mine = own_addresses(&Store(tx), a)?;
    // For its own calendars, the provider does it.
    if outbox::account_of(tx, e.calendar_id)?.is_some() || !e.organizer.0.as_ref().is_some_and(|o| mine.contains(&plain(&o.address))) {
        return Ok(());
    }
    let is_sender = |address: &str| plain(address) == plain(sender);
    for r in &i.events {
        let Some(g) = r.guests.iter().find(|g| is_sender(&g.person.address)) else { continue };
        let answer = events::answer_from(g.answer);
        let row = match r.instead_of.filter(|_| r.series_id.is_some()) {
            None => Some(e.clone()),
            Some(at) => {
                let id = EventRow::occurrence_id(e.id, at);
                match tx.get::<EventRow>(&id)? {
                    Some(c) => Some(c),
                    None if core::is_in_series(&to_calendar(e), at) && !e.skipped.0.contains(&at) => {
                        let c = one_of(e, at);
                        tx.insert(&c)?;
                        Some(c)
                    }
                    None => None,
                }
            }
        };
        if let Some(row) = row.filter(|row| row.guests.0.iter().any(|g| is_sender(&g.person.address) && g.answer != answer)) {
            tx.edit(&row.id, |e: &mut EventRow| e.guests.0.iter_mut().filter(|g| is_sender(&g.person.address)).for_each(|g| g.answer = answer.clone()))?;
        }
    }
    Ok(())
}

/// An event came from the provider: mails that invite to it lead there. If one was made from the mail before, it goes away.
pub fn linked(tx: &Tx<Engage>, owner: UserId, e: &EventRow) -> Result<()> {
    for i in tx.all(InviteRow::query().filter(InviteRow::OWNER_ID.eq(owner)).filter(InviteRow::UID.eq(&*e.uid)))? {
        let Some(m) = tx.get::<MessageRow>(&i.id)? else { continue };
        let Some(old) = m.invite.0.as_ref().map(|i| i.event_id).filter(|o| *o != Some(e.id)) else { continue };
        if let Some(old) = old.map(|o| tx.get::<EventRow>(&o)).transpose()?.flatten().filter(|o| o.uid == e.uid)
            && outbox::account_of(tx, old.calendar_id)?.is_none()
        {
            for c in children(&Store(tx), old.id)? {
                events::remove_child(&Store(tx), &c)?;
            }
            tx.delete::<EventRow>(&old.id)?;
        }
        tx.edit(&m.id, |m: &mut MessageRow| {
            if let Some(i) = &mut m.invite.0 {
                i.event_id = Some(e.id);
            }
        })?;
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn words() {
        // The first day of 2026 in Berlin.
        let (starts_at, ends_at) = (1_767_258_000_000, 1_767_261_600_000);
        let mut e = EventRow {
            id: Id::new(), calendar_id: Id::new(), uid: "u".into(), title: "T".into(), description: String::new(), location: String::new(), link: None, all_day: false, starts_at, ends_at,
            time_zone: "Europe/Berlin".into(), repeats: None, skipped: Json(vec![]), over_at: ends_at, series_id: None, instead_of: None, state: "confirmed".into(), busy: true, organizer: Json(None),
            guests: Json(vec![]), reminders: Json(None), edited_at: 1,
        };
        (e.location, e.link, e.repeats) = ("Room 1".into(), Some("https://a.example/x".into()), Some("FREQ=DAILY".into()));
        let words = in_words(&e, "Hello");
        assert_eq!(words, "Hello\n\nWhen: Thu 1 Jan 2026, 10:00 - 11:00 (Europe/Berlin)\nIt repeats.\nWhere: Room 1\nLink: https://a.example/x");
        assert_eq!(title(&EventRow { title: " ".into(), ..e }), "Without a title");
    }
}
