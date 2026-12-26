//! Calendars that are followed by their link (ICS). They can only be read. The link is in the encrypted store, as it is often
//! the only secret of the calendar.
use crate::{Cx, Engage, accounts::one_space, events::hash, tables::{RemoteEventRow, SourceRow}, thinking};
use engage_core::rules::{HOUR, MINUTE, calendars::new_member, events, checks::{color, name}, error, invalid, now, preference_id};
use engage_api::*;
use engage_core::{calendar as core, provider::{ProviderError, link::{self, Fetched}}};
use std::collections::{BTreeMap, BTreeSet};
use twodb_contract::Planned;
use twodb_sdk::prelude::*;

/// How often it is asked.
const PAUSE: i64 = HOUR;
/// Rows in one transaction.
const SOME: usize = 500;

pub fn register(r: &mut Registrar<Engage>) {
    r.method(add);
    r.job(read);
}
pub fn place(id: Id<CalendarRow>) -> String {
    format!("link/{id}")
}
fn job(calendar: Id<CalendarRow>) -> Planned<ReadLink> {
    ReadLink { calendar }.once(format!("link/{calendar}"))
}
/// Every minute, with all rows.
pub fn check(tx: &Tx<Engage>) -> Result<()> {
    for s in tx.all(SourceRow::query().filter(SourceRow::ACCOUNT_ID.is_null()).filter(SourceRow::NEXT_AT.le(now())))? {
        if tx.get::<CalendarRow>(&s.id)?.is_some_and(|c| tx.is_member(c.owner_id).unwrap_or(false)) {
            tx.enqueue(job(s.id))?;
        }
    }
    Ok(())
}
fn no_calendar(why: impl Into<std::borrow::Cow<'static, str>>) -> Error {
    error("engage.not_a_calendar", why)
}

async fn add(cx: Cx, r: AddCalendarLink) -> Result<CalendarRow> {
    let (user, space) = (cx.user()?, one_space(&cx)?);
    color(&r.color)?;
    let url = r.url.trim().to_string();
    if url.is_empty() || url.len() > 5000 || !url.contains("://") {
        return Err(invalid("Enter the whole link, with https:// or webcal://."));
    }
    let zone = cx.db().get(preference_id(user)).await?.map_or("UTC".into(), |p: PreferenceRow| p.time_zone);
    let fetched = link::fetch(&cx.http(), &url, None).await.map_err(|e| match e {
        ProviderError::Refused { why } => no_calendar(why),
        e => error("engage.cannot_connect", e.to_string()),
    })?;
    let Fetched::Calendar { bytes, etag } = fetched else { return Err(no_calendar("The link gives no calendar.")) };
    let file = parsed(bytes, zone.clone()).await?.ok_or_else(|| no_calendar("The link gives no calendar."))?;
    let given = r.name.map(|n| n.trim().to_string()).filter(|n| !n.is_empty());
    let own: String = file.name.chars().filter(|c| !c.is_control()).take(200).collect();
    let title = given.unwrap_or(if own.trim().is_empty() { "Calendar".into() } else { own.trim().into() });
    name(&title, "The name")?;
    let id = Id::new();
    let c = CalendarRow {
        id, owner_id: user, account_id: None, name: title, color: r.color, time_zone: file.time_zone.as_deref().and_then(core::zone).or(core::zone(&zone)).unwrap_or("UTC").into(), for_everybody: false,
        read_only: true, from_link: true, checked_at: None, problem: None,
    };
    let new = c.clone();
    cx.db()
        .unfiltered("a calendar is followed by its link")
        .tx(move |tx| {
            tx.insert_in(&new, &[space])?;
            tx.insert(&new_member(id, user))?;
            // If this stops halfway, the job goes on after a while.
            tx.insert(&SourceRow { id, account_id: None, remote_id: String::new(), cursor: None, next_at: now() + 5 * MINUTE })?;
            tx.encrypted_kv().set(&place(id), &url)
        })
        .await?;
    save(&cx, id, file, etag).await?;
    Ok(cx.db().get(id).await?.unwrap_or(c))
}
async fn parsed(bytes: impl AsRef<[u8]> + std::marker::Send + 'static, zone: String) -> Result<Option<core::Calendar>> {
    // A strange file is the same as none.
    Ok(thinking(move || core::read(bytes.as_ref(), &zone).ok()).await.unwrap_or(None))
}

async fn read(cx: Cx, job: ReadLink) -> Result<()> {
    let id = job.calendar;
    let db = || cx.db().unfiltered("reading a calendar by its link");
    let found = db()
        .tx(move |tx| {
            let (Some(c), Some(s)) = (tx.get::<CalendarRow>(&id)?, tx.get::<SourceRow>(&id)?) else { return Ok(None) };
            let zone = tx.get(&preference_id(c.owner_id))?.map_or("UTC".into(), |p: PreferenceRow| p.time_zone);
            let url = tx.encrypted_kv().get::<String>(&place(id))?.map(Secret::into_revealed);
            Ok::<_, Error>(url.map(|u| (u, s.cursor, zone)))
        })
        .await?;
    let Some((url, etag, zone)) = found else { return Ok(()) };
    let done = link::fetch(&cx.http(), &url, etag.as_deref()).await;
    let (problem, wait) = match done {
        Ok(Fetched::NotModified) => (None, PAUSE),
        Ok(Fetched::Calendar { bytes, etag }) => match parsed(bytes, zone).await? {
            Some(file) => return save(&cx, id, file, etag).await,
            None => (Some("The link does not give a calendar any more.".to_string()), PAUSE),
        },
        Err(e) => {
            info!(calendar = %id, "the link of a calendar: {}", e.code());
            let wait = match &e {
                ProviderError::Later { seconds } => (*seconds as i64 * 1000).clamp(MINUTE, 24 * HOUR),
                ProviderError::Refused { .. } => PAUSE,
                _ => PAUSE / 4,
            };
            (Some(match e {
                ProviderError::Refused { why } => why,
                e => e.to_string(),
            }), wait)
        }
    };
    // What is here stays, also if the link does not work any more.
    db().tx(move |tx| finish(tx, id, None, problem, wait)).await
}
fn finish(tx: &Tx<Engage>, id: Id<CalendarRow>, etag: Option<Option<String>>, problem: Option<String>, wait: i64) -> Result<()> {
    if tx.get::<CalendarRow>(&id)?.is_none() || tx.get::<SourceRow>(&id)?.is_none() {
        return Ok(());
    }
    tx.edit(&id, |s: &mut SourceRow| {
        s.next_at = now() + wait;
        s.cursor = etag.unwrap_or(s.cursor.take());
    })?;
    tx.edit(&id, |c: &mut CalendarRow| {
        if problem.is_none() {
            c.checked_at = Some(now());
        }
        c.problem = problem;
    })?;
    Ok(())
}

/// The rows of a file, under the ids they have in it.
fn rows(file: core::Calendar, calendar: Id<CalendarRow>) -> BTreeMap<String, EventRow> {
    let id_of = |remote: &str| Id::derived("engage.link_event", &format!("{calendar}/{remote}"));
    let series: BTreeSet<String> = file.events.iter().filter(|e| e.series_id.is_none() && e.repeats.is_some()).map(|e| e.id.clone()).collect();
    let mut all = BTreeMap::new();
    for e in file.events {
        let remote = e.id.clone();
        let part = e.series_id.clone().filter(|s| series.contains(s)).zip(e.instead_of);
        let (id, series_id) = match &part {
            Some((s, at)) => (EventRow::occurrence_id(id_of(s), *at), Some(id_of(s))),
            None => (id_of(&remote), None),
        };
        let mut row = events::from_calendar(e, id, calendar, series_id);
        if part.is_none() {
            // Its series is not in the file.
            row.instead_of = None;
        }
        if let Some(row) = events::fitting(row) {
            all.insert(remote, row);
        }
    }
    all
}
/// Writes only what is different, some at a time. The `etag` comes last, so that an interruption is made up for.
async fn save(cx: &Cx, id: Id<CalendarRow>, file: core::Calendar, etag: Option<String>) -> Result<()> {
    if file.cut || file.unreadable > 0 {
        info!(calendar = %id, cut = file.cut, unreadable = file.unreadable, "a calendar was not read completely");
    }
    let db = || cx.db().unfiltered("saving a calendar that is followed by its link");
    let known = db().all(RemoteEventRow::query().filter(RemoteEventRow::CALENDAR_ID.eq(id))).await?;
    let known: BTreeMap<String, RemoteEventRow> = known.into_iter().map(|r| (r.remote_id.clone(), r)).collect();
    let (changed, gone) = thinking(move || {
        let rows = rows(file, id);
        let gone: Vec<_> = known.values().filter(|k| !rows.contains_key(&k.remote_id)).cloned().collect();
        let new = rows.into_iter().map(|(remote, row)| (hash(&row), remote, row));
        let changed: Vec<_> = new.filter(|(hash, remote, _)| known.get(remote).is_none_or(|k| k.hash != *hash)).collect();
        (changed, gone)
    })
    .await?;
    for some in gone.chunks(SOME) {
        let some = some.to_vec();
        db().tx(move |tx| {
            for r in some {
                if tx.get::<EventRow>(&r.event_id)?.is_some() {
                    tx.delete::<EventRow>(&r.event_id)?;
                }
                tx.delete::<RemoteEventRow>(&(r.calendar_id, r.remote_id))?;
            }
            Ok::<_, Error>(())
        })
        .await?;
    }
    for some in changed.chunks(SOME) {
        let some = some.to_vec();
        db().tx(move |tx| {
            // It was deleted meanwhile.
            if tx.get::<CalendarRow>(&id)?.is_none() {
                return Ok(());
            }
            for (hash, remote_id, row) in some {
                match tx.get::<EventRow>(&row.id)? {
                    Some(_) => drop(tx.edit(&row.id.clone(), |e: &mut EventRow| *e = row.clone())?),
                    None => tx.insert(&row)?,
                }
                let key = (id, remote_id.clone());
                match tx.get::<RemoteEventRow>(&key)? {
                    Some(r) if r.event_id == row.id => drop(tx.edit(&key, |r: &mut RemoteEventRow| r.hash = hash)?),
                    old => {
                        if let Some(old) = old {
                            // It belongs to a series now, or not any more.
                            if tx.get::<EventRow>(&old.event_id)?.is_some() {
                                tx.delete::<EventRow>(&old.event_id)?;
                            }
                            tx.delete::<RemoteEventRow>(&key)?;
                        }
                        tx.insert(&RemoteEventRow { calendar_id: id, remote_id, event_id: row.id, version: String::new(), hash })?;
                    }
                }
            }
            Ok::<_, Error>(())
        })
        .await?;
    }
    db().tx(move |tx| finish(tx, id, Some(etag), None, PAUSE)).await
}
