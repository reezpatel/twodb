//! Reminders. Browsers in which the user has allowed it get a notification, also when Engage is closed. Pages that are open ask
//! `engage.event.reminders`, and other plugins hear `EventSoon`.
use crate::{Cx, DAY, Engage, HOUR, MINUTE, calendar::EARLIEST, events::{self, between, declined, occurrences, to_calendar}, addresses_of, now, order::preference_id, thinking};
use engage_api::*;
use engage_core::calendar::{self as core, local_start};
use std::collections::BTreeSet;
use twodb_sdk::{Push, prelude::*};

/// After a longer pause of the server, nobody wants to hear of what is over.
const LATE: i64 = DAY;
/// Whole days begin at another time in each time zone.
const ZONES: i64 = 15 * 60 * MINUTE;

pub fn register(r: &mut Registrar<Engage>) {
    r.method(list);
    r.every("soon", Duration::from_secs(60), soon);
    r.job(remind);
}

/// What one user sees, for finding out when to remind.
struct Seen {
    rows: Vec<EventRow>,
    views: Vec<CalendarMemberRow>,
    zone: String,
    mine: Vec<String>,
}
fn seen(tx: &Tx<Engage>, user: UserId, from: i64, until: i64) -> Result<Seen> {
    let views: Vec<_> = tx.all(CalendarMemberRow::query().filter(CalendarMemberRow::USER_ID.eq(user)))?.into_iter().filter(|v| v.shown).collect();
    let calendars: Vec<_> = views.iter().map(|v| v.calendar_id).collect();
    Ok(Seen {
        rows: between(tx, &calendars, from - ZONES, until + i64::from(EARLIEST) * MINUTE + ZONES)?, views, zone: tx.get(&preference_id(user))?.map_or("UTC".into(), |p: PreferenceRow| p.time_zone),
        mine: addresses_of(tx, user)?,
    })
}
/// What is due after `from`, up to and with `until`. The earliest first.
fn due(s: &Seen, from: i64, until: i64) -> Vec<Reminder> {
    let mut all = vec![];
    // An event that has begun is still reminded of if its time was in this window.
    for (i, starts_at, _) in occurrences(&s.rows, from - ZONES, until + i64::from(EARLIEST) * MINUTE + ZONES) {
        let e = &s.rows[i];
        if e.state == "cancelled" || declined(e, &s.mine) {
            continue;
        }
        let begins = if e.all_day { local_start(starts_at, &s.zone) } else { starts_at };
        let usual = s.views.iter().find(|v| v.calendar_id == e.calendar_id).map(|v| &v.reminders.0);
        let minutes: BTreeSet<u32> = e.reminders.0.as_ref().or(usual).into_iter().flatten().copied().collect();
        for m in minutes {
            let at = begins - i64::from(m) * MINUTE;
            if at > from && at <= until {
                all.push(Reminder { event: e.clone(), starts_at, at });
            }
        }
    }
    all.sort_by_key(|r| (r.at, r.starts_at, r.event.id));
    all
}

async fn list(cx: Cx, r: ListReminders) -> Result<Vec<Reminder>> {
    let user = cx.user()?;
    let until = now();
    let from = r.after.clamp(until - LATE, until);
    let seen = cx.db().tx(move |tx| seen(tx, user, from, until)).await?;
    thinking(move || due(&seen, from, until)).await
}

/// Every minute. The time up to which it was done is kept, so a restart loses nothing and repeats nothing.
async fn soon(cx: Cx) -> Result<()> {
    let until = now();
    let db = || cx.db().unfiltered("events that begin soon");
    let (from, all) = db()
        .tx(move |tx| {
            let last = tx.kv().get::<i64>("soon")?.unwrap_or(until - MINUTE);
            let from = last.clamp(until - LATE, until);
            let all = tx.members()?.into_iter().map(|m| Ok((m.user, seen(tx, m.user, from, until)?))).collect::<Result<Vec<_>>>()?;
            Ok::<_, Error>((from, all))
        })
        .await?;
    let found = thinking(move || all.iter().flat_map(|(user, s)| due(s, from, until).into_iter().map(|r| (*user, r))).collect::<Vec<_>>()).await?;
    db().tx(move |tx| {
        let mut told = BTreeSet::new();
        for (user, r) in &found {
            if tx.get::<EventRow>(&r.event.id)?.is_none_or(|e| events::hash(&e) != events::hash(&r.event)) {
                continue;
            }
            // Several people can have the same calendar.
            if told.insert((r.event.id, r.starts_at, r.at)) {
                tx.emit_about(EventSoon { event: r.event.id, starts_at: r.starts_at }, &r.event)?;
            }
            tx.enqueue(Remind { user: *user, event: r.event.id, starts_at: r.starts_at })?;
        }
        tx.kv().set("soon", &until)
    })
    .await
}

/// What the service worker of the website gets, see `webapp/engage/public/sw.js`.
#[derive(serde::Serialize)]
struct Note {
    title: String,
    body: String,
    workspace: WorkspaceId,
    event: Id<EventRow>,
    /// Where the event is in the calendar, for the page that a click opens.
    day: String,
}
async fn remind(cx: Cx, job: Remind) -> Result<()> {
    let Remind { user, event, starts_at } = job;
    let found = cx
        .db()
        .unfiltered("an event to remind of")
        .tx(move |tx| {
            let Some(e) = tx.get::<EventRow>(&event)? else { return Ok(None) };
            // It may have been taken away from the user since.
            let sees = tx.get::<CalendarMemberRow>(&(e.calendar_id, user))?.is_some();
            let zone = tx.get(&preference_id(user))?.map_or("UTC".into(), |p: PreferenceRow| p.time_zone);
            Ok::<_, Error>(Some((e, zone)).filter(|_| sees))
        })
        .await?;
    let Some((e, zone)) = found else { return Ok(()) };
    let ends_at = starts_at + (e.ends_at - e.starts_at).max(MINUTE);
    let over = if e.all_day { local_start(ends_at, &zone) } else { ends_at };
    if e.state == "cancelled" || over <= now() {
        return Ok(());
    }
    let when = core::when(&core::Event { starts_at, ends_at: starts_at + (e.ends_at - e.starts_at), time_zone: zone.clone(), ..to_calendar(&e) });
    let short = |t: &str, most: usize| t.trim().chars().take(most).collect::<String>();
    let title = Some(short(&e.title, 200)).filter(|t| !t.is_empty()).unwrap_or("Without a title".into());
    let place = short(&e.location, 200);
    let note = Note { title, body: if place.is_empty() { when } else { format!("{when}\n{place}") }, workspace: cx.scope().workspace, event, day: core::day(starts_at, if e.all_day { "UTC" } else { &zone }) };
    let keep = Duration::from_millis((over - now()).clamp(15 * MINUTE, 24 * HOUR) as u64);
    cx.push(user, Push::new(&note).urgent().keep(keep).replaces(format!("event/{event}"))).await.map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_meet_without_a_gap() {
        let e = EventRow { reminders: Json(Some(vec![10])), ..events::tests::event() };
        let at = e.starts_at - 10 * MINUTE;
        let s = Seen { rows: vec![e], views: vec![], zone: "UTC".into(), mine: vec![] };
        assert_eq!((due(&s, at - MINUTE, at).len(), due(&s, at, at + MINUTE).len(), due(&s, at - MINUTE, at - 1).len()), (1, 0, 0));
    }
}
