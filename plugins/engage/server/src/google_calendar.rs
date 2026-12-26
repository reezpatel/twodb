//! Keeps the calendars of Google the same, both ways: first what is new there, then what was changed here.
//!
//! What came from there is written without `on_change`, so it never goes back. What was sent comes back with the `etag` we know.
//! If both sides changed something, the later change wins, and a change wins over deleting.
use crate::{Cx, Engage, accounts::with, calendar, events::hash, failed, fetch, invites, outbox::{self, EVENT, NO_EVENT, PATIENCE}, providers::Live, store::Store, tables::{CursorRow, PushRow, RemoteEventRow, SourceRow}};
use engage_core::rules::{calendars::{EARLIEST, account_calendar, new_member}, events::{self, children, one_of, over_at, remove_child}, now, own_addresses, plain};
use engage_api::*;
use engage_core::{calendar as core, provider::{self, Calendars, Change as Item, EventState, ProviderError, Remote}};
use std::{collections::{BTreeMap, BTreeSet}, time::Instant};
use twodb_contract::Planned;
use twodb_sdk::prelude::*;

type Asked<T> = Result<T, ProviderError>;
const PART: &str = "calendars";
/// Then the rest waits for the next job.
const LONG: Duration = Duration::from_secs(5 * 60);

pub fn register(r: &mut Registrar<Engage>) {
    r.job(sync);
}
pub fn job(account: Id<AccountRow>) -> Planned<SyncCalendars> {
    SyncCalendars { account }.once(format!("calendars/{account}"))
}

async fn sync(cx: Cx, job: SyncCalendars) -> Result<()> {
    let id = job.account;
    let on = cx.db().unfiltered("looking at calendars").tx(move |tx| Ok::<_, Error>(fetch::usable(tx, id)?.is_some_and(|a| a.calendars))).await?;
    if !on {
        return Ok(());
    }
    let done = with(&cx, id, async |l: &Live| both_ways(&cx, id, l).await).await;
    fetch::part_done(&cx, id, PART, done).await
}
async fn both_ways(cx: &Cx, id: Id<AccountRow>, live: &Live) -> Asked<()> {
    let google = live.calendars()?;
    let began = Instant::now();
    let there = google.calendars().await?;
    if there.is_empty() {
        // There is always one. Otherwise all of them would be taken away here.
        return Err(ProviderError::Connection { why: "Google sent no calendars".into() });
    }
    let sources = cx.db().unfiltered("the list of calendars").tx(move |tx| take_calendars(tx, id, there)).await.map_err(failed)?;
    for s in sources {
        if began.elapsed() > LONG {
            return cx.enqueue(job(id)).await.map_err(failed);
        }
        pull(cx, id, google, s).await?;
    }
    push(cx, id, google).await
}

/// Adds, changes and removes calendars, and gives those that are there now.
fn take_calendars(tx: &Tx<Engage>, id: Id<AccountRow>, there: Vec<provider::Calendar>) -> Result<Vec<SourceRow>> {
    let Some(a) = fetch::usable(tx, id)?.filter(|a| a.calendars) else { return Ok(vec![]) };
    let known = tx.all(SourceRow::query().filter(SourceRow::ACCOUNT_ID.eq(id)))?;
    for s in known.iter().filter(|s| !there.iter().any(|c| c.id == s.remote_id)) {
        calendar::remove(tx, s.id)?;
    }
    let mut all = vec![];
    for c in there {
        let color = if engage_core::rules::checks::color(&c.color).is_ok() { c.color } else { a.color.clone() };
        let time_zone: String = core::zone(&c.time_zone).unwrap_or("UTC").into();
        let name: String = c.name.chars().filter(|c| !c.is_control()).take(200).collect();
        let name = if name.trim().is_empty() { a.address.clone() } else { name };
        if let Some(s) = known.iter().find(|s| s.remote_id == c.id) {
            tx.edit(&s.id, |row: &mut CalendarRow| (row.name, row.color, row.time_zone, row.read_only) = (name, color, time_zone, c.read_only))?;
            all.push(s.clone());
            continue;
        }
        let row = CalendarRow { read_only: c.read_only, ..account_calendar(&a, name, color, time_zone) };
        tx.insert_in(&row, &tx.spaces_of::<AccountRow>(&id)?)?;
        let reminders = c.reminders.into_iter().filter(|m| *m <= EARLIEST).take(10).collect();
        tx.insert(&CalendarMemberRow { reminders: Json(reminders), ..new_member(row.id, a.owner_id) })?;
        let s = SourceRow { id: row.id, account_id: Some(id), remote_id: c.id, cursor: None, next_at: 0 };
        tx.insert(&s)?;
        all.push(s);
    }
    Ok(all)
}

// ---- To and from Google ----

fn to_google(e: &EventRow, series: Option<String>) -> provider::Event {
    let person = |p: &Person| provider::Person { name: p.name.clone(), address: p.address.clone() };
    let guest = |g: &Guest| provider::Guest {
        person: person(&g.person),
        answer: match g.answer {
            Answer::Waiting => provider::Answer::Waiting,
            Answer::Yes => provider::Answer::Yes,
            Answer::No => provider::Answer::No,
            Answer::Maybe => provider::Answer::Maybe,
        },
        optional: g.optional,
    };
    provider::Event {
        uid: e.uid.clone(), title: e.title.clone(), description: e.description.clone(), location: e.location.clone(), link: e.link.clone(), all_day: e.all_day, starts_at: e.starts_at, ends_at: e.ends_at,
        time_zone: e.time_zone.clone(), repeats: e.repeats.clone(), skipped: e.skipped.0.clone(), series, instead_of: e.instead_of,
        state: match &*e.state {
            "cancelled" => EventState::Cancelled,
            "tentative" => EventState::Tentative,
            _ => EventState::Confirmed,
        },
        busy: e.busy, organizer: e.organizer.0.as_ref().map(person), guests: e.guests.0.iter().map(guest).collect(), reminders: e.reminders.0.clone(), edited_at: e.edited_at,
    }
}
fn from_google(e: provider::Event, id: Id<EventRow>, calendar_id: Id<CalendarRow>, series: Option<&EventRow>) -> EventRow {
    let person = |p: provider::Person| Person { name: p.name, address: p.address };
    let guest = |g: provider::Guest| Guest {
        person: person(g.person),
        answer: match g.answer {
            provider::Answer::Waiting => Answer::Waiting,
            provider::Answer::Yes => Answer::Yes,
            provider::Answer::No => Answer::No,
            provider::Answer::Maybe => Answer::Maybe,
        },
        optional: g.optional,
    };
    let state = match e.state {
        EventState::Confirmed => "confirmed",
        EventState::Tentative => "tentative",
        EventState::Cancelled => "cancelled",
    };
    // Of a day that is left out, Google tells nothing but the day.
    if let (Some(s), Some(at), EventState::Cancelled) = (series, e.instead_of, e.state) {
        return EventRow { id, state: state.into(), edited_at: e.edited_at, ..one_of(s, at) };
    }
    EventRow {
        id, calendar_id, uid: e.uid, title: e.title, description: e.description, location: e.location, link: e.link, all_day: e.all_day, starts_at: e.starts_at, ends_at: e.ends_at, time_zone: e.time_zone,
        repeats: e.repeats.filter(|_| series.is_none()), skipped: Json(if series.is_none() { e.skipped } else { vec![] }), over_at: 0, series_id: series.map(|s| s.id), instead_of: e.instead_of.filter(|_| series.is_some()),
        state: state.into(), busy: e.busy, organizer: Json(e.organizer.map(person)), guests: Json(e.guests.into_iter().map(guest).collect()), reminders: Json(e.reminders), edited_at: e.edited_at,
    }
}

// ---- What is new there ----

/// Everything after the cursor. It moves only at the end, so that a changed day always finds its series.
async fn pull(cx: &Cx, account: Id<AccountRow>, google: &impl Calendars, s: SourceRow) -> Asked<()> {
    let db = || cx.db().unfiltered("events from Google");
    let mut full = s.cursor.is_none();
    let (mut at, mut seen, mut days) = (s.cursor.clone(), BTreeSet::new(), vec![]);
    loop {
        let page = match google.changes(&s.remote_id, at.as_deref()).await {
            Err(ProviderError::CursorGone) if at.is_some() => {
                (full, at, seen, days) = (true, None, BTreeSet::new(), vec![]);
                continue;
            }
            page => page?,
        };
        let more = page.more && at.as_ref() != Some(&page.cursor);
        let mut some = vec![];
        for item in page.items {
            if let (true, Item::Saved(r)) = (full, &item) {
                seen.insert(r.id.clone());
            }
            match item {
                Item::Saved(r) if r.item.series.is_some() => days.push(r),
                item => some.push(item),
            }
        }
        let calendar = s.id;
        db().tx(move |tx| {
            let Some(to) = Into::open(tx, account, calendar)? else { return Ok(()) };
            some.into_iter().try_for_each(|item| match item {
                Item::Saved(r) => to.take(r),
                Item::Gone(id) => to.gone(&id),
            })
        }).await.map_err(failed)?;
        at = Some(page.cursor);
        if !more {
            break;
        }
    }
    let calendar = s.id;
    for some in days.chunks(200) {
        let some = some.to_vec();
        db().tx(move |tx| {
            let Some(to) = Into::open(tx, account, calendar)? else { return Ok(()) };
            some.into_iter().try_for_each(|r| to.take(r))
        }).await.map_err(failed)?;
    }
    db().tx(move |tx| {
        let Some(to) = Into::open(tx, account, calendar)? else { return Ok(()) };
        if full {
            for r in tx.all(RemoteEventRow::query().filter(RemoteEventRow::CALENDAR_ID.eq(calendar)))? {
                // Without a version, it is only being made.
                if !r.version.is_empty() && !seen.contains(&r.remote_id) {
                    to.gone(&r.remote_id)?;
                }
            }
        }
        tx.edit(&calendar, |s: &mut SourceRow| s.cursor = at)?;
        tx.edit(&calendar, |c: &mut CalendarRow| c.problem = None).map(drop)
    }).await.map_err(failed)
}

/// Takes over events into one calendar.
struct Into<'t, 'a> {
    tx: &'t Tx<'a, Engage>,
    owner: UserId,
    calendar: Id<CalendarRow>,
    /// Those who organize what belongs to the user: the own addresses, and that of the calendar.
    own: Vec<String>,
}
impl<'t, 'a> Into<'t, 'a> {
    /// `None` if it was taken away meanwhile.
    fn open(tx: &'t Tx<'a, Engage>, account: Id<AccountRow>, calendar: Id<CalendarRow>) -> Result<Option<Self>> {
        let Some(a) = tx.get(&account)?.filter(|a: &AccountRow| a.state != "removing" && a.calendars) else { return Ok(None) };
        let Some(s) = tx.get::<SourceRow>(&calendar)? else { return Ok(None) };
        let mut own = own_addresses(&Store(tx), &a)?;
        own.push(plain(&s.remote_id));
        Ok(Some(Into { tx, owner: a.owner_id, calendar, own }))
    }
    fn known(&self, remote: &str) -> Result<Option<RemoteEventRow>> {
        self.tx.get(&(self.calendar, remote.to_string()))
    }
    fn waits(&self, e: Id<EventRow>) -> Result<Option<PushRow>> {
        self.tx.get(&(EVENT.to_string(), e.to_string()))
    }

    fn take(&self, r: Remote<provider::Event>) -> Result<()> {
        let (tx, mut known) = (self.tx, self.known(&r.id)?);
        if known.as_ref().is_some_and(|k| k.version == r.etag) {
            return Ok(());
        }
        let key = (NO_EVENT.to_string(), format!("{}/{}", self.calendar, r.id));
        if let Some(p) = tx.get::<PushRow>(&key)? {
            if r.item.edited_at <= p.at {
                return Ok(());
            }
            // It was changed there after it was deleted here.
            tx.delete::<PushRow>(&key)?;
        }
        let series = match &r.item.series {
            Some(s) => self.known(s)?.map(|k| tx.get::<EventRow>(&k.event_id)).transpose()?.flatten().filter(|s| s.series_id.is_none()),
            None => None,
        };
        let cancelled = r.item.state == EventState::Cancelled;
        if cancelled && series.is_none() {
            return self.gone(&r.id);
        }
        let own_id = || -> Result<Id<EventRow>> {
            let id = Id::derived("engage.google_event", &format!("{}/{}", self.calendar, r.id));
            // One that was moved to another calendar keeps its id there.
            Ok(if tx.get::<EventRow>(&id)?.is_some_and(|e| e.calendar_id != self.calendar) { Id::new() } else { id })
        };
        let id = match (&series, r.item.instead_of, &known) {
            (Some(s), Some(at), _) => EventRow::occurrence_id(s.id, at),
            (_, _, Some(k)) => k.event_id,
            _ => own_id()?,
        };
        if let (Some(s), Some(at), true) = (&series, r.item.instead_of, cancelled)
            && s.skipped.0.contains(&at)
        {
            return match tx.get::<EventRow>(&id)? {
                Some(c) => remove_child(&Store(tx), &c),
                None => Ok(()),
            };
        }
        // It stood alone before its series came, or the other way round.
        if let Some(k) = known.take_if(|k| k.event_id != id) {
            if let Some(old) = tx.get::<EventRow>(&k.event_id)? {
                remove_child(&Store(tx), &old)?;
            } else {
                tx.delete::<RemoteEventRow>(&(k.calendar_id, k.remote_id))?;
            }
        }
        let at = r.item.edited_at;
        let Some(row) = events::fitting(from_google(r.item, id, self.calendar, series.as_ref())) else {
            warn!(calendar = %self.calendar, "an event of Google was left out, as its time cannot be right");
            return Ok(());
        };
        let same = hash(&row);
        if let (Some(p), Some(_)) = (self.waits(id)?, tx.get::<EventRow>(&id)?) {
            // Ours is sent with the new version: nothing else changed there, or ours is the later one.
            if known.as_ref().is_some_and(|k| k.hash == same) || p.at > at {
                return self.note(&r.id, id, r.etag, None);
            }
            outbox::drop_row(tx, EVENT, id)?;
        }
        self.write(row)?;
        self.note(&r.id, id, r.etag, Some(same))
    }
    /// Without a hash, what both sides had last stays unknown.
    fn note(&self, remote: &str, event_id: Id<EventRow>, version: String, hash: Option<String>) -> Result<()> {
        let key = (self.calendar, remote.to_string());
        match self.tx.get::<RemoteEventRow>(&key)? {
            Some(_) => self.tx.edit(&key, |r: &mut RemoteEventRow| {
                (r.event_id, r.version) = (event_id, version);
                r.hash = hash.unwrap_or(std::mem::take(&mut r.hash));
            }).map(drop),
            None => self.tx.insert(&RemoteEventRow { calendar_id: self.calendar, remote_id: key.1, event_id, version, hash: hash.unwrap_or_default() }),
        }
    }
    fn write(&self, row: EventRow) -> Result<()> {
        let tx = self.tx;
        let Some(old) = tx.get::<EventRow>(&row.id)? else {
            tx.insert(&row)?;
            return if row.series_id.is_none() { invites::linked(tx, self.owner, &row) } else { Ok(()) };
        };
        if old == row {
            return Ok(());
        }
        tx.edit(&row.id, |e: &mut EventRow| *e = row.clone())?;
        if old.repeats.is_some() {
            let series = events::to_calendar(&row);
            for c in children(&Store(tx), row.id)? {
                // Google forgets changed days if they are not in the series any more.
                if !c.instead_of.is_some_and(|at| core::is_in_series(&series, at)) {
                    remove_child(&Store(tx), &c)?;
                }
            }
        }
        if old.uid != row.uid { invites::linked(tx, self.owner, &row) } else { Ok(()) }
    }
    /// It was deleted there.
    fn gone(&self, remote: &str) -> Result<()> {
        let tx = self.tx;
        outbox::drop_row(tx, NO_EVENT, format!("{}/{remote}", self.calendar))?;
        let Some(k) = self.known(remote)? else { return Ok(()) };
        let Some(e) = tx.get::<EventRow>(&k.event_id)? else { return tx.delete::<RemoteEventRow>(&(k.calendar_id, k.remote_id)) };
        let ours = e.organizer.0.as_ref().is_none_or(|o| self.own.contains(&plain(&o.address)));
        if ours && e.series_id.is_none() && self.waits(e.id)?.is_some() {
            // It was changed here meanwhile, so it is made again.
            return tx.delete::<RemoteEventRow>(&(k.calendar_id, k.remote_id));
        }
        for c in children(&Store(tx), e.id)? {
            remove_child(&Store(tx), &c)?;
        }
        remove_child(&Store(tx), &e)
    }
}

// ---- What was changed here ----

/// Whether one change was sent.
enum Sent {
    Yes,
    /// There was nothing to do.
    Nothing,
}
async fn push(cx: &Cx, account: Id<AccountRow>, google: &impl Calendars) -> Asked<()> {
    let due = cx.db().unfiltered("changes for Google").tx(move |tx| {
        let mut all = outbox::due(tx, account, EVENT)?;
        // A series comes before its days.
        let mut days = BTreeMap::new();
        for p in &all {
            let e = p.event_id.map(|e| tx.get::<EventRow>(&e)).transpose()?.flatten();
            days.insert(p.id.clone(), e.is_some_and(|e| e.series_id.is_some()));
        }
        all.sort_by_key(|p| days[&p.id]);
        // Then nothing is lost if an event was moved and the second half does not work.
        all.extend(outbox::due(tx, account, NO_EVENT)?);
        Ok::<_, Error>(all)
    }).await.map_err(failed)?;
    let (mut works, mut no, mut problem, mut broken) = (false, false, None, vec![]);
    for p in due {
        let done = if p.what == EVENT { push_event(cx, account, google, &p).await } else { push_gone(cx, account, google, &p).await };
        match done {
            Ok(Sent::Yes) => works = true,
            Ok(Sent::Nothing) => {}
            Err(ProviderError::Refused { why }) => {
                no = true;
                refused(cx, account, google, p, why).await?;
            }
            Err(e @ ProviderError::Connection { .. }) => {
                problem = Some(e);
                broken.push(p);
                if broken.len() >= 3 && !works {
                    break;
                }
            }
            Err(e) => return Err(e),
        }
    }
    for p in broken {
        // It works with others, so it is about this one.
        if works && p.failures >= PATIENCE {
            no = true;
            refused(cx, account, google, p, "It could not be sent.".into()).await?;
            continue;
        }
        cx.db().unfiltered("a change waits").tx(move |tx| outbox::wait(tx, &p)).await.map_err(failed)?;
    }
    match problem {
        Some(e) if !works => Err(e),
        // The user still has to hear of what was refused just now.
        _ if works && !no => cx.db().unfiltered("changes work").tx(move |tx| {
            let key = (account, fetch::refused(PART));
            if tx.get::<CursorRow>(&key)?.is_some() { tx.delete::<CursorRow>(&key) } else { Ok(()) }
        }).await.map_err(failed),
        _ => Ok(()),
    }
}

/// What has to be done with a changed event.
enum Next {
    Nothing,
    /// Its series is not there yet.
    Later,
    Change { calendar: String, remote: String, version: String, event: Box<EventRow>, series: Option<String> },
    Insert { calendar: String, event: Box<EventRow>, series: Option<String>, remote: Option<String> },
}
fn next(tx: &Tx<Engage>, p: &PushRow, new_id: impl Fn(&str) -> Option<String>) -> Result<Next> {
    let now = tx.get::<PushRow>(&(p.what.clone(), p.id.clone()))?;
    let event = p.event_id.map(|e| tx.get::<EventRow>(&e)).transpose()?.flatten();
    let (Some(p), Some(mut e)) = (now, event) else {
        outbox::drop_row(tx, EVENT, &p.id)?;
        return Ok(Next::Nothing);
    };
    let c = tx.get::<CalendarRow>(&e.calendar_id)?.filter(|c| !c.read_only);
    let Some((s, _)) = tx.get::<SourceRow>(&e.calendar_id)?.zip(c) else {
        outbox::drop_row(tx, EVENT, &p.id)?;
        return Ok(Next::Nothing);
    };
    let of = |e: Id<EventRow>| tx.all(RemoteEventRow::query().filter(RemoteEventRow::EVENT_ID.eq(e)).filter(RemoteEventRow::CALENDAR_ID.eq(s.id)));
    let series = match e.series_id {
        Some(id) => match of(id)?.into_iter().find(|r| !r.version.is_empty()) {
            Some(r) => Some(r.remote_id),
            None => return Ok(Next::Later),
        },
        None => None,
    };
    if let Some(r) = of(e.id)?.into_iter().find(|r| !r.version.is_empty()) {
        if r.hash == hash(&e) && !p.tell {
            outbox::sent(tx, &p)?;
            return Ok(Next::Nothing);
        }
        return Ok(Next::Change { calendar: s.remote_id, remote: r.remote_id, version: r.version, event: Box::new(e), series });
    }
    let mut remote = None;
    if series.is_none() && let Some(mut id) = new_id(&e.uid) {
        if tx.get::<RemoteEventRow>(&(s.id, id.clone()))?.is_some_and(|r| r.event_id != e.id) {
            // Two events with one uid.
            e.uid = format!("{}/{}", e.id, e.uid);
            id = new_id(&e.uid).unwrap_or(id);
        }
        // Before it is made. If the answer gets lost, it is known when it comes back.
        if tx.get::<RemoteEventRow>(&(s.id, id.clone()))?.is_none() {
            tx.insert(&RemoteEventRow { calendar_id: s.id, remote_id: id.clone(), event_id: e.id, version: String::new(), hash: String::new() })?;
        }
        remote = Some(id);
    }
    Ok(Next::Insert { calendar: s.remote_id, event: Box::new(e), series, remote })
}

async fn push_event(cx: &Cx, account: Id<AccountRow>, google: &impl Calendars, p: &PushRow) -> Asked<Sent> {
    let db = || cx.db().unfiltered("an event for Google");
    // Again if it was changed there just now.
    for _ in 0..4 {
        let this = p.clone();
        let event = db().tx(move |tx| this.event_id.map(|e| tx.get::<EventRow>(&e)).transpose()).await.map_err(failed)?.flatten();
        // Which id it gets there.
        let known: BTreeMap<String, String> = event.into_iter().flat_map(|e| [e.uid.clone(), format!("{}/{}", e.id, e.uid)]).filter_map(|u| Some((u.clone(), google.new_id(&u)?))).collect();
        let this = p.clone();
        let next = db().tx(move |tx| next(tx, &this, |uid| known.get(uid).cloned())).await.map_err(failed)?;
        let (mut sent, done, made) = match next {
            Next::Nothing => return Ok(Sent::Nothing),
            Next::Later => {
                let p = p.clone();
                db().tx(move |tx| outbox::wait(tx, &p)).await.map_err(failed)?;
                return Ok(Sent::Nothing);
            }
            Next::Change { calendar, remote, version, event, series } => {
                match google.change(&calendar, &remote, Some(&version), &to_google(&event, series), p.tell).await {
                    Err(ProviderError::Changed) => {
                        again(cx, account, google, p, &calendar, &remote).await?;
                        continue;
                    }
                    // It is gone there.
                    Err(e @ ProviderError::Refused { .. }) => {
                        if google.get(&calendar, &remote).await?.is_some() {
                            return Err(e);
                        }
                        again(cx, account, google, p, &calendar, &remote).await?;
                        continue;
                    }
                    r => (event, r?, None),
                }
            }
            Next::Insert { calendar, event, series, remote } => {
                let r = google.insert(&calendar, &to_google(&event, series), p.tell).await?;
                (event, r, remote)
            }
        };
        sent.over_at = over_at(&sent);
        let p = p.clone();
        db().tx(move |tx| {
            let Some(e) = tx.get::<EventRow>(&sent.id)? else {
                // Deleted meanwhile. Then nobody knew what it is called there.
                if tx.get::<SourceRow>(&sent.calendar_id)?.is_some() {
                    outbox::event_left(tx, account, &sent, &done.id)?;
                }
                return Ok(());
            };
            let Some(to) = Into::open(tx, account, e.calendar_id)?.filter(|_| e.calendar_id == sent.calendar_id) else { return Ok(()) };
            if let Some(made) = made.filter(|m| *m != done.id)
                && let Some(r) = tx.get::<RemoteEventRow>(&(e.calendar_id, made))?
            {
                tx.delete::<RemoteEventRow>(&(r.calendar_id, r.remote_id))?;
            }
            let series = e.series_id.map(|s| tx.get::<EventRow>(&s)).transpose()?.flatten();
            let there = events::fitting(from_google(done.item, e.id, e.calendar_id, series.as_ref())).unwrap_or(e.clone());
            let same = hash(&there);
            if outbox::sent(tx, &p)? {
                // Google fills in some things, such as the organizer and its own uid.
                to.write(EventRow { edited_at: e.edited_at, ..there })?;
            }
            to.note(&done.id, e.id, done.etag, Some(same))
        }).await.map_err(failed)?;
        return Ok(Sent::Yes);
    }
    // Somebody changes it all the time.
    let p = p.clone();
    db().tx(move |tx| outbox::wait(tx, &p)).await.map_err(failed)?;
    Ok(Sent::Nothing)
}
/// Reads one event again, and decides which change wins.
async fn again(cx: &Cx, account: Id<AccountRow>, google: &impl Calendars, p: &PushRow, calendar: &str, remote: &str) -> Asked<()> {
    let (now, id, remote) = (google.get(calendar, remote).await?, p.calendar_id, remote.to_string());
    cx.db().unfiltered("an event was changed on both sides").tx(move |tx| {
        let Some(to) = id.map(|c| Into::open(tx, account, c)).transpose()?.flatten() else { return Ok(()) };
        match now {
            Some(r) => to.take(r),
            None => to.gone(&remote),
        }
    }).await.map_err(failed)
}
async fn push_gone(cx: &Cx, account: Id<AccountRow>, google: &impl Calendars, p: &PushRow) -> Asked<Sent> {
    let db = || cx.db().unfiltered("a deleted event for Google");
    let id = p.calendar_id;
    let source = db().tx(move |tx| id.map(|c| tx.get::<SourceRow>(&c)).transpose()).await.map_err(failed)?.flatten();
    let Some(s) = source.filter(|s| s.account_id == Some(account)) else {
        let p = p.clone();
        db().tx(move |tx| outbox::drop_row(tx, NO_EVENT, p.id)).await.map_err(failed)?;
        return Ok(Sent::Nothing);
    };
    google.delete(&s.remote_id, &p.remote_id, None, p.tell).await?;
    let p = p.clone();
    db().tx(move |tx| outbox::sent(tx, &p)).await.map_err(failed)?;
    Ok(Sent::Yes)
}

/// Google does not take a change, and never will. The event is again what it is there, and the user is told.
async fn refused(cx: &Cx, account: Id<AccountRow>, google: &impl Calendars, p: PushRow, why: String) -> Asked<()> {
    info!(account = %account, "Google does not take a change of an event");
    let db = || cx.db().unfiltered("a change that Google does not take");
    let this = p.clone();
    let (place, title) = db().tx(move |tx| {
        let s = this.calendar_id.map(|c| tx.get::<SourceRow>(&c)).transpose()?.flatten();
        let e = this.event_id.map(|e| tx.get::<EventRow>(&e)).transpose()?.flatten();
        let known = this.event_id.map(|e| tx.first(RemoteEventRow::query().filter(RemoteEventRow::EVENT_ID.eq(e)).filter(RemoteEventRow::VERSION.ne("")))).transpose()?.flatten();
        let remote = if this.what == NO_EVENT { Some(this.remote_id.clone()) } else { known.map(|k| k.remote_id) };
        Ok::<_, Error>((s.map(|s| s.remote_id).zip(remote), e.map(|e| e.title).unwrap_or_default()))
    }).await.map_err(failed)?;
    let now_there = match &place {
        Some((calendar, remote)) => google.get(calendar, remote).await?,
        None => None,
    };
    db().tx(move |tx| {
        outbox::drop_row(tx, &p.what, &p.id)?;
        if let Some(((_, remote), to)) = place.zip(p.calendar_id.map(|c| Into::open(tx, account, c)).transpose()?.flatten()) {
            // As if nothing was known, so that it is written again.
            if let Some(k) = to.known(&remote)? {
                tx.edit(&(k.calendar_id, k.remote_id), |k: &mut RemoteEventRow| k.version = "?".into())?;
            }
            match now_there {
                Some(r) => to.take(r)?,
                None => to.gone(&remote)?,
            }
        }
        let what = if title.is_empty() { "an event".into() } else { format!("“{}”", title.chars().take(80).collect::<String>()) };
        note_refused(tx, account, PART, &format!("Google did not take a change of {what}: {why}"))
    }).await.map_err(failed)
}
/// The user sees it for a day, or until the next change works.
pub fn note_refused(tx: &Tx<Engage>, account: Id<AccountRow>, part: &str, text: &str) -> Result<()> {
    fetch::change(tx, account, &fetch::refused(part), |c| (c.done, c.checked_at) = (true, now()))?;
    fetch::set_problem(tx, account, part, Some(text.chars().take(500).collect()))
}
