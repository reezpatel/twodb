//! Events, also those that repeat. A changed occurrence is a row of its own, whose id follows from its series and its time. What
//! follows from a change is in [`changed`], so it is the same for methods and for apps that were offline.
use crate::{Cx, DAY, Engage, addresses_of, calendar::{EARLIEST, reminders, writable}, edited, from_core, invalid, invites, is_address, not_found, now, ours, outbox, plain, tables::RemoteEventRow, thinking, to_core};
use engage_api::*;
use engage_core::calendar::{self as core, zone};
use std::collections::{BTreeMap, BTreeSet};
use twodb_sdk::prelude::*;

/// In one question.
const LONGEST: i64 = 400 * DAY;
const MOST_GUESTS: usize = 500;
const MOST_SKIPPED: usize = 5000;
/// Years 1800 to 2300, as in the core.
const TIMES: std::ops::Range<i64> = -5_364_662_400_000..10_413_792_000_000;

pub fn register(r: &mut Registrar<Engage>) {
    r.method(list);
    r.method(get);
    r.method(save);
    r.method(delete);
    r.check(check);
    r.on_change(changed);
}

// ---- To and from the core ----

pub fn to_calendar(e: &EventRow) -> core::Event {
    let guest = |g: &Guest| core::Guest { person: to_core(&g.person), answer: answer_to(&g.answer), optional: g.optional };
    core::Event {
        id: e.id.to_string(), calendar_id: e.calendar_id.to_string(), uid: e.uid.clone(), title: e.title.clone(), description: e.description.clone(), location: e.location.clone(), link: e.link.clone(),
        all_day: e.all_day, starts_at: e.starts_at, ends_at: e.ends_at, time_zone: e.time_zone.clone(), repeats: e.repeats.clone(), skipped: e.skipped.0.clone(), over_at: e.over_at,
        series_id: e.series_id.map(|s| s.to_string()), instead_of: e.instead_of, state: e.state.clone(), busy: e.busy, organizer: e.organizer.0.as_ref().map(to_core),
        guests: e.guests.0.iter().map(guest).collect(), reminders: e.reminders.0.clone(), edited_at: e.edited_at,
    }
}
/// The content. Ids and calendar are for the caller to say.
pub fn from_calendar(e: core::Event, id: Id<EventRow>, calendar_id: Id<CalendarRow>, series_id: Option<Id<EventRow>>) -> EventRow {
    let guest = |g: core::Guest| Guest { person: from_core(g.person), answer: answer_from(g.answer), optional: g.optional };
    EventRow {
        id, calendar_id, uid: e.uid, title: e.title, description: e.description, location: e.location, link: e.link, all_day: e.all_day, starts_at: e.starts_at, ends_at: e.ends_at,
        time_zone: e.time_zone, repeats: e.repeats, skipped: Json(e.skipped), over_at: e.over_at, series_id, instead_of: e.instead_of, state: e.state, busy: e.busy,
        organizer: Json(e.organizer.map(from_core)), guests: Json(e.guests.into_iter().map(guest).collect()), reminders: Json(e.reminders), edited_at: e.edited_at,
    }
}
pub fn answer_to(a: &Answer) -> core::Answer {
    match a {
        Answer::Waiting => core::Answer::Waiting,
        Answer::Yes => core::Answer::Yes,
        Answer::No => core::Answer::No,
        Answer::Maybe => core::Answer::Maybe,
    }
}
pub fn answer_from(a: core::Answer) -> Answer {
    match a {
        core::Answer::Waiting => Answer::Waiting,
        core::Answer::Yes => Answer::Yes,
        core::Answer::No => Answer::No,
        core::Answer::Maybe => Answer::Maybe,
    }
}
pub fn over_at(e: &EventRow) -> i64 {
    core::over_at(&to_calendar(e))
}

/// Of the content. When it was edited is not part of it.
pub fn hash(e: &EventRow) -> String {
    let e = EventRow { edited_at: 0, over_at: 0, ..e.clone() };
    text_hash(&e)
}
pub fn text_hash(of: &impl serde::Serialize) -> String {
    Id::<EventRow>::derived("engage.hash", &serde_json::to_string(of).unwrap_or_default()).to_string()
}
/// One occurrence as a row of its own, not changed yet.
pub fn one_of(series: &EventRow, at: i64) -> EventRow {
    let ends_at = at + (series.ends_at - series.starts_at);
    EventRow {
        id: EventRow::occurrence_id(series.id, at), starts_at: at, ends_at, over_at: ends_at, repeats: None, skipped: Json(vec![]), series_id: Some(series.id), instead_of: Some(at), ..series.clone()
    }
}
/// An event from outside in a form that can be changed here later. `None` if its time cannot be right.
pub fn fitting(mut e: EventRow) -> Option<EventRow> {
    let cut = |t: &mut String, most: usize| t.truncate(t.floor_char_boundary(most));
    cut(&mut e.title, 2000);
    cut(&mut e.location, 5000);
    cut(&mut e.description, 200_000);
    e.link = e.link.filter(|l| !l.is_empty() && is_link(l));
    e.ends_at = e.ends_at.max(e.starts_at);
    if e.all_day {
        e.starts_at -= e.starts_at.rem_euclid(DAY);
        e.ends_at = (e.ends_at - e.ends_at.rem_euclid(DAY)).max(e.starts_at + DAY);
        e.time_zone = "UTC".into();
    } else {
        e.time_zone = zone(&e.time_zone).unwrap_or("UTC").into();
    }
    if !TIMES.contains(&e.starts_at) || !TIMES.contains(&e.ends_at) || e.uid.trim().is_empty() || e.uid.len() > 1000 || e.uid.contains(char::is_control) {
        return None;
    }
    e.repeats = e.repeats.map(|r| core::check_rule(&r).unwrap_or(r));
    e.guests.0.truncate(MOST_GUESTS);
    e.skipped.0.truncate(MOST_SKIPPED);
    if let Some(all) = &mut e.reminders.0 {
        all.retain(|m| *m <= EARLIEST);
        all.truncate(10);
    }
    if e.edited_at <= 0 {
        e.edited_at = now();
    }
    e.over_at = over_at(&e);
    Some(e)
}
fn is_link(l: &str) -> bool {
    l.len() <= 5000 && !l.contains(|c: char| c.is_whitespace() || c.is_control())
}

// ---- Reading ----

pub fn children(tx: &Tx<Engage>, series: Id<EventRow>) -> Result<Vec<EventRow>> {
    tx.all(EventRow::query().filter(EventRow::SERIES_ID.eq(series)).order(EventRow::INSTEAD_OF.asc()))
}
/// All events that may happen between two times, with all changed occurrences of those that repeat.
pub fn between(tx: &Tx<Engage>, calendars: &[Id<CalendarRow>], from: i64, until: i64) -> Result<Vec<EventRow>> {
    let mut all = vec![];
    for c in calendars {
        all.extend(tx.all(EventRow::query().filter(EventRow::CALENDAR_ID.eq(*c)).filter(EventRow::OVER_AT.ge(from)).filter(EventRow::STARTS_AT.lt(until)))?);
    }
    let there: BTreeSet<_> = all.iter().map(|e| e.id).collect();
    let series: Vec<_> = all.iter().filter(|e| e.repeats.is_some()).map(|e| e.id).collect();
    for some in series.chunks(500) {
        // One that was moved to next month is still missing on its old day.
        let changed = tx.all(EventRow::query().filter(EventRow::SERIES_ID.is_in(some.iter().map(|s| Some(*s)))))?;
        all.extend(changed.into_iter().filter(|e| !there.contains(&e.id)));
    }
    Ok(all)
}
/// Each time something happens, the earliest first, with the row it belongs to and the time in its series.
pub fn occurrences(rows: &[EventRow], from: i64, until: i64) -> Vec<(usize, i64, i64)> {
    let place: BTreeMap<String, usize> = rows.iter().enumerate().map(|(i, e)| (e.id.to_string(), i)).collect();
    let events: Vec<_> = rows.iter().map(to_calendar).collect();
    core::occurrences(&events, from, until).into_iter().map(|o| (place[&o.event.id], o.starts_at, o.ends_at)).collect()
}

async fn list(cx: Cx, r: ListEvents) -> Result<Vec<Occurrence>> {
    let (from, until) = (r.from, r.until);
    if from >= until || until.saturating_sub(from) > LONGEST {
        return Err(invalid("Ask for up to 400 days."));
    }
    let rows = cx
        .db()
        .tx(move |tx| {
            let mut calendars: Vec<_> = tx.all(CalendarRow::query())?.into_iter().map(|c| c.id).collect();
            calendars.retain(|c| r.calendars.is_empty() || r.calendars.contains(c));
            between(tx, &calendars, from, until)
        })
        .await?;
    thinking(move || occurrences(&rows, from, until).into_iter().map(|(i, starts_at, ends_at)| Occurrence { event: rows[i].clone(), starts_at, ends_at }).collect()).await
}
async fn get(cx: Cx, r: GetEvent) -> Result<EventRow> {
    cx.db().get(r.id).await?.ok_or_else(not_found)
}
pub fn search(tx: &Tx<Engage>, text: &str, count: u32) -> Result<Vec<EventRow>> {
    if text.trim().is_empty() {
        return Ok(vec![]);
    }
    let calendars: Vec<_> = tx.all(CalendarRow::query())?.into_iter().map(|c| c.id).collect();
    let q = EventRow::query().search(starts_of_words(text)).filter(EventRow::CALENDAR_ID.is_in(calendars));
    // A day that is left out is no event.
    tx.all(q.filter(EventRow::SERIES_ID.is_null().or(EventRow::STATE.ne("cancelled"))).order(EventRow::STARTS_AT.desc()).limit(count))
}
/// While somebody types, the last word is not finished. Quotes stay as they are.
pub fn starts_of_words(text: &str) -> String {
    if text.contains('"') {
        return text.into();
    }
    text.split_whitespace().map(|w| if w.ends_with('*') || w.chars().count() < 2 { w.to_string() } else { format!("{w}*") }).collect::<Vec<_>>().join(" ")
}

// ---- Changing ----

/// The series and one of its times, if it takes place then.
fn takes_place(e: &EventRow, at: i64) -> Result<()> {
    if e.skipped.0.contains(&at) || !core::is_in_series(&to_calendar(e), at) {
        return Err(invalid("This event does not take place on that day any more."));
    }
    Ok(())
}
/// Those of the user are the ones that count. A rule in its usual form, so it can be compared.
fn tidied(e: EventRow) -> EventRow {
    let repeats = e.repeats.filter(|r| !r.trim().is_empty()).map(|r| core::check_rule(&r).unwrap_or(r));
    let link = e.link.map(|l| l.trim().to_string()).filter(|l| !l.is_empty());
    let guests = e.guests.0.into_iter().map(|g| Guest { person: Person { name: g.person.name.trim().into(), address: g.person.address.trim().into() }, ..g }).collect();
    let mut e = EventRow { title: e.title.trim().into(), location: e.location.trim().into(), link, repeats, guests: Json(guests), edited_at: now(), ..e };
    e.time_zone = if e.all_day { "UTC".into() } else { zone(&e.time_zone).map_or(e.time_zone, String::from) };
    if e.uid.trim().is_empty() {
        e.uid = core::new_uid();
    }
    e.over_at = over_at(&e);
    e
}
/// The new place of days that are left out, after a series was changed.
fn moved_days(old: &EventRow, new: &EventRow, days: &[i64]) -> Vec<i64> {
    let (old, new) = (to_calendar(old), to_calendar(new));
    let mut all: Vec<_> = days.iter().filter_map(|d| core::moved(&old, &new, *d)).collect();
    all.sort();
    all.dedup();
    all
}
fn same_times(a: &EventRow, b: &EventRow) -> bool {
    (a.starts_at, a.all_day, &a.time_zone, &a.repeats) == (b.starts_at, b.all_day, &b.time_zone, &b.repeats)
}
/// A changed occurrence in another series, or at another time of the same one. `None` if the series has nothing there.
fn moved_child(old: &EventRow, new: &EventRow, child: &EventRow) -> Option<EventRow> {
    let was = child.instead_of?;
    let at = core::moved(&to_calendar(old), &to_calendar(new), was)?;
    // One that was put to another time by hand stays there.
    let by = if child.starts_at == was { at - was } else { 0 };
    let mut c = EventRow { id: EventRow::occurrence_id(new.id, at), calendar_id: new.calendar_id, uid: new.uid.clone(), series_id: Some(new.id), instead_of: Some(at), ..child.clone() };
    (c.starts_at, c.ends_at) = (c.starts_at + by, c.ends_at + by);
    c.over_at = over_at(&c);
    Some(c)
}

async fn save(cx: Cx, r: SaveEvent) -> Result<EventRow> {
    let user = cx.user()?;
    cx.db()
        .tx(move |tx| {
            let given = r.event;
            tx.get::<CalendarRow>(&given.calendar_id)?.ok_or_else(not_found)?;
            let Some(old) = tx.get::<EventRow>(&given.id)? else {
                // Occurrences are made with their series.
                let new = tidied(EventRow { series_id: None, instead_of: None, ..given });
                tx.insert(&new)?;
                if r.tell_guests {
                    invites::tell(tx, user, None, &new)?;
                }
                return tx.get(&new.id)?.ok_or_else(not_found);
            };
            // What the caller cannot know, or must not change.
            let kept = |e: EventRow| EventRow { uid: old.uid.clone(), organizer: Json(old.organizer.0.clone().or(e.organizer.0)), ..e };
            let new = tidied(kept(given));
            let which = if old.repeats.is_some() { r.which } else { Which::All };
            let (before, saved) = match which {
                Which::All => {
                    let new = EventRow { series_id: old.series_id, instead_of: old.instead_of, repeats: new.repeats.clone().filter(|_| old.series_id.is_none()), ..new };
                    (old.clone(), tx.edit(&old.id, |e: &mut EventRow| *e = new)?)
                }
                Which::OnlyThis { starts_at } => {
                    takes_place(&old, starts_at)?;
                    let mut one = EventRow {
                        id: EventRow::occurrence_id(old.id, starts_at), calendar_id: old.calendar_id, series_id: Some(old.id), instead_of: Some(starts_at), repeats: None, skipped: Json(vec![]), ..new
                    };
                    one.over_at = over_at(&one);
                    match tx.get::<EventRow>(&one.id)? {
                        Some(was) => (was, tx.edit(&one.id.clone(), |e: &mut EventRow| *e = one)?),
                        None => {
                            tx.insert(&one)?;
                            (old.clone(), one)
                        }
                    }
                }
                Which::FromHere { starts_at } => {
                    takes_place(&old, starts_at)?;
                    match core::split(&to_calendar(&old), starts_at) {
                        // From the first one on: all of them.
                        None => (old.clone(), tx.edit(&old.id, |e: &mut EventRow| *e = new)?),
                        Some((first, rest)) => {
                            let rest = from_calendar(rest, Id::new(), old.calendar_id, None);
                            let mut later = EventRow { id: rest.id, uid: rest.uid.clone(), series_id: None, instead_of: None, ..new };
                            if later.repeats == old.repeats {
                                later.repeats = rest.repeats.clone();
                            }
                            later.skipped = Json(if same_times(&rest, &later) { rest.skipped.0.clone() } else { moved_days(&rest, &later, &rest.skipped.0) });
                            later.over_at = over_at(&later);
                            let changed: Vec<_> = children(tx, old.id)?.into_iter().filter(|c| c.instead_of.is_some_and(|i| i >= starts_at)).collect();
                            for c in &changed {
                                tx.delete::<EventRow>(&c.id)?;
                            }
                            let first = from_calendar(first, old.id, old.calendar_id, None);
                            let first = tx.edit(&old.id, |e: &mut EventRow| *e = EventRow { edited_at: now(), ..first })?;
                            tx.insert(&later)?;
                            for c in changed.iter().filter_map(|c| moved_child(&rest, &later, c)) {
                                tx.insert(&EventRow { edited_at: now(), ..c })?;
                            }
                            if r.tell_guests {
                                invites::tell(tx, user, Some(&old), &first)?;
                            }
                            (EventRow { guests: Json(vec![]), ..old.clone() }, later)
                        }
                    }
                }
            };
            if r.tell_guests {
                invites::tell(tx, user, Some(&before), &saved)?;
            }
            tx.get(&saved.id)?.ok_or_else(not_found)
        })
        .await
        .map_err(ours)
}

async fn delete(cx: Cx, r: DeleteEvent) -> Result<()> {
    let user = cx.user()?;
    cx.db()
        .tx(move |tx| {
            let old: EventRow = tx.get(&r.id)?.ok_or_else(not_found)?;
            let which = if old.repeats.is_some() { r.which } else { Which::All };
            let all = |tx: &Tx<Engage>| {
                tx.delete::<EventRow>(&old.id)?;
                if r.tell_guests { invites::call_off(tx, user, &old) } else { Ok(()) }
            };
            match which {
                Which::All => all(tx),
                Which::OnlyThis { starts_at } => {
                    takes_place(&old, starts_at)?;
                    let id = EventRow::occurrence_id(old.id, starts_at);
                    let gone = match tx.get::<EventRow>(&id)? {
                        Some(c) => {
                            // This leaves the day out as well.
                            tx.delete::<EventRow>(&id)?;
                            c
                        }
                        None => {
                            tx.edit(&old.id, |e: &mut EventRow| {
                                e.skipped.0.push(starts_at);
                                e.edited_at = now();
                            })?;
                            one_of(&old, starts_at)
                        }
                    };
                    if r.tell_guests { invites::call_off(tx, user, &gone) } else { Ok(()) }
                }
                Which::FromHere { starts_at } => {
                    takes_place(&old, starts_at)?;
                    let Some((first, _)) = core::split(&to_calendar(&old), starts_at) else { return all(tx) };
                    for c in children(tx, old.id)?.into_iter().filter(|c| c.instead_of.is_some_and(|i| i >= starts_at)) {
                        tx.delete::<EventRow>(&c.id)?;
                    }
                    let first = from_calendar(first, old.id, old.calendar_id, None);
                    let first = tx.edit(&old.id, |e: &mut EventRow| *e = EventRow { edited_at: now(), ..first })?;
                    if r.tell_guests { invites::tell(tx, user, Some(&old), &first) } else { Ok(()) }
                }
            }
        })
        .await
        .map_err(ours)
}

// ---- What a user may change ----

fn text(text: &str, most: usize, what: &str) -> Result<()> {
    if text.len() > most { Err(invalid(format!("{what} is too long."))) } else { Ok(()) }
}
fn check(tx: &Tx<Engage>, c: &Change<EventRow>) -> Result<()> {
    if let Some(old) = &c.old
        // It was deleted just before, and a job takes away what was in it.
        && tx.get::<CalendarRow>(&old.calendar_id)?.is_some()
    {
        writable(tx, old.calendar_id)?;
    }
    let Some(new) = &c.new else { return Ok(()) };
    if c.old.as_ref().is_none_or(|o| o.calendar_id != new.calendar_id) {
        writable(tx, new.calendar_id)?;
    }
    if new.uid.trim().is_empty() || new.uid.contains(char::is_control) {
        return Err(invalid("The uid of the event is missing."));
    }
    for (t, most, what) in [(&new.uid, 1000, "The uid"), (&new.title, 2000, "The title"), (&new.location, 5000, "The place"), (&new.description, 200_000, "The text")] {
        text(t, most, what)?;
    }
    if new.link.as_ref().is_some_and(|l| !is_link(l)) {
        return Err(invalid("The link is wrong."));
    }
    if !TIMES.contains(&new.starts_at) || !TIMES.contains(&new.ends_at) {
        return Err(invalid("The time is wrong."));
    }
    if new.ends_at < new.starts_at || (new.all_day && new.ends_at == new.starts_at) {
        return Err(invalid("It ends before it starts."));
    }
    if new.all_day && (new.starts_at.rem_euclid(DAY), new.ends_at.rem_euclid(DAY)) != (0, 0) {
        return Err(invalid("Whole days begin and end at midnight UTC."));
    }
    if zone(&new.time_zone).is_none() {
        return Err(invalid("There is no such time zone."));
    }
    // One from outside may be too special for us. The rest of that event can still be changed.
    if let Some(rule) = new.repeats.as_ref().filter(|r| c.old.as_ref().is_none_or(|o| o.repeats.as_ref() != Some(r))) {
        core::check_rule(rule).map_err(|e| invalid(e.to_string()))?;
    }
    if !["confirmed", "tentative", "cancelled"].contains(&&*new.state) {
        return Err(invalid("An event is confirmed, tentative or cancelled."));
    }
    if new.guests.0.len() > MOST_GUESTS || new.skipped.0.len() > MOST_SKIPPED {
        return Err(invalid("There are too many guests, or too many days that are left out."));
    }
    let known = |g: &Guest| c.old.as_ref().is_some_and(|o| o.guests.0.iter().any(|x| x.person.address == g.person.address));
    if let Some(g) = new.guests.0.iter().find(|g| !is_address(&g.person.address) && !known(g)) {
        return Err(invalid(format!("\"{}\" is not a mail address.", g.person.address.chars().take(100).collect::<String>())));
    }
    if let Some(all) = &new.reminders.0 {
        reminders(all)?;
    }
    let part = (new.series_id, new.instead_of);
    match part {
        _ if c.old.as_ref().is_some_and(|o| (o.series_id, o.instead_of) != part) => Err(invalid("An occurrence stays in its series.")),
        (None, None) => Ok(()),
        (Some(series), Some(at)) => {
            if new.repeats.is_some() || !new.skipped.0.is_empty() {
                return Err(invalid("One occurrence cannot repeat."));
            }
            if c.old.is_some() {
                return Ok(());
            }
            let series: EventRow = tx.get(&series)?.ok_or_else(|| invalid("The series of this occurrence does not exist."))?;
            if new.id != EventRow::occurrence_id(series.id, at) || series.series_id.is_some() || series.calendar_id != new.calendar_id {
                return Err(invalid("The id of a changed occurrence is made from its series and its time."));
            }
            Ok(())
        }
        _ => Err(invalid("A changed occurrence needs its series and its time.")),
    }
}

/// With all rows, after a change by the user.
fn changed(tx: &Tx<Engage>, c: &Change<EventRow>) -> Result<()> {
    match (&c.old, &c.new) {
        (old, Some(new)) => {
            let mut now = new.clone();
            now.edited_at = edited(old.as_ref().map(|o| o.edited_at), new.edited_at);
            if new.all_day {
                now.time_zone = "UTC".into();
            }
            let series = old.as_ref().filter(|o| o.repeats.is_some());
            if let Some(old) = series
                && !same_times(old, &now)
                && old.skipped == now.skipped
            {
                now.skipped = Json(moved_days(old, &now, &old.skipped.0));
            }
            now.over_at = over_at(&now);
            if now != *new {
                tx.edit(&new.id, |e: &mut EventRow| *e = now.clone())?;
            }
            let moves = old.as_ref().filter(|o| o.calendar_id != now.calendar_id);
            if let Some(old) = moves {
                outbox::event_gone(tx, old)?;
                forget_remote(tx, old)?;
            }
            outbox::event_saved(tx, &now)?;
            if let Some(old) = series
                && (moves.is_some() || !same_times(old, &now))
            {
                follow_series(tx, old, &now)?;
            }
            Ok(())
        }
        (Some(old), None) => {
            outbox::event_gone(tx, old)?;
            forget_remote(tx, old)?;
            match (old.series_id, old.instead_of) {
                // The day is left out from now on. Otherwise the series would have it again.
                (Some(series), Some(at)) => {
                    let Some(series) = tx.get::<EventRow>(&series)? else { return Ok(()) };
                    if series.skipped.0.contains(&at) || !core::is_in_series(&to_calendar(&series), at) {
                        return Ok(());
                    }
                    let series = tx.edit(&series.id, |e: &mut EventRow| {
                        e.skipped.0.push(at);
                        e.over_at = over_at(e);
                        e.edited_at = now();
                    })?;
                    outbox::event_saved(tx, &series)
                }
                _ => {
                    for c in children(tx, old.id)? {
                        remove_child(tx, &c)?;
                    }
                    Ok(())
                }
            }
        }
        _ => Ok(()),
    }
}
/// What is known about it at the provider. `outbox` has what is still to be done there.
fn forget_remote(tx: &Tx<Engage>, e: &EventRow) -> Result<()> {
    let known = RemoteEventRow::query().filter(RemoteEventRow::EVENT_ID.eq(e.id)).filter(RemoteEventRow::CALENDAR_ID.eq(e.calendar_id));
    tx.all(known)?.into_iter().try_for_each(|r| tx.delete::<RemoteEventRow>(&(r.calendar_id, r.remote_id)))
}
/// Without its day being left out, and without telling the provider: its series does that.
pub fn remove_child(tx: &Tx<Engage>, c: &EventRow) -> Result<()> {
    forget_remote(tx, c)?;
    outbox::drop_row(tx, outbox::EVENT, c.id)?;
    tx.delete::<EventRow>(&c.id)
}
/// The changed occurrences go with their series to another calendar or another time.
fn follow_series(tx: &Tx<Engage>, old: &EventRow, new: &EventRow) -> Result<()> {
    let all = children(tx, old.id)?;
    for c in &all {
        remove_child(tx, c)?;
    }
    for c in all.iter() {
        let child = if same_times(old, new) { Some(EventRow { calendar_id: new.calendar_id, ..c.clone() }) } else { moved_child(old, new, c) };
        if let Some(child) = child
            && tx.get::<EventRow>(&child.id)?.is_none()
        {
            tx.insert(&child)?;
            outbox::event_saved(tx, &child)?;
        }
    }
    Ok(())
}

/// Whether the user has said no.
pub fn declined(e: &EventRow, mine: &[String]) -> bool {
    e.guests.0.iter().any(|g| matches!(g.answer, Answer::No) && mine.contains(&plain(&g.person.address)))
}
/// The guest that the user is, if any.
pub fn me_in(tx: &Tx<Engage>, user: UserId, e: &EventRow) -> Result<Option<Person>> {
    let mine = addresses_of(tx, user)?;
    Ok(e.guests.0.iter().find(|g| mine.contains(&plain(&g.person.address))).map(|g| g.person.clone()))
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// 10 to 11 o'clock in Berlin on the first day of 2026.
    pub fn event() -> EventRow {
        EventRow {
            id: Id::new(), calendar_id: Id::new(), uid: "u".into(), title: "T".into(), description: String::new(), location: String::new(), link: None, all_day: false, starts_at: 1_767_258_000_000,
            ends_at: 1_767_261_600_000, time_zone: "Europe/Berlin".into(), repeats: None, skipped: Json(vec![]), over_at: 1_767_261_600_000, series_id: None, instead_of: None, state: "confirmed".into(),
            busy: true, organizer: Json(None), guests: Json(vec![]), reminders: Json(None), edited_at: 1,
        }
    }
    #[test]
    fn from_outside() {
        let good = event();
        assert_eq!(fitting(good.clone()), Some(good.clone()));
        let odd = EventRow {
            title: "ä".repeat(2000), link: Some("a b".into()), all_day: true, time_zone: "Nowhere".into(), ends_at: 0, reminders: Json(Some((0..20).chain([EARLIEST + 1]).collect())),
            skipped: Json(vec![1; 6000]), edited_at: 0, repeats: Some("freq=daily".into()), ..good.clone()
        };
        let e = fitting(odd).unwrap();
        assert_eq!((e.title.len(), e.link, e.time_zone.as_str(), e.starts_at % DAY, e.ends_at - e.starts_at), (2000, None, "UTC", 0, DAY));
        assert_eq!((e.reminders.0.unwrap().len(), e.skipped.0.len(), e.repeats.as_deref(), e.edited_at > 0), (10, 5000, Some("FREQ=DAILY"), true));
        for odd in [EventRow { starts_at: i64::MAX, ..good.clone() }, EventRow { uid: " ".into(), ..good.clone() }, EventRow { starts_at: i64::MIN + 1, ..good }] {
            assert_eq!(fitting(odd), None);
        }
    }
}
