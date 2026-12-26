//! Keeps the contacts of a Google account the same, both ways. The rules are those of `google_calendar`.
//!
//! Google gives a new contact its id. If its answer gets lost, the contact is found again by its content.
use crate::{Cx, Engage, accounts::with, events::text_hash, failed, fetch, files::{load, picture, save}, google_calendar::note_refused, outbox::{self, CONTACT, NO_CONTACT, PATIENCE}, providers::Live, store::Store, tables::{CursorRow, PushRow, RemoteContactRow, RemoteGroupRow}};
use engage_core::rules::{contacts::{self, touch_groups, write_values}, now};
use engage_api::*;
use engage_core::provider::{self, Change as Item, Contacts, ProviderError, Remote, ValueKind};
use std::{collections::BTreeSet, time::Instant};
use twodb_contract::Planned;
use twodb_sdk::prelude::*;

type Asked<T> = Result<T, ProviderError>;
const PART: &str = "contacts";
const LONG: Duration = Duration::from_secs(5 * 60);
/// Pictures in one job.
const PHOTOS: u32 = 300;

pub fn register(r: &mut Registrar<Engage>) {
    r.job(sync);
}
pub fn job(account: Id<AccountRow>) -> Planned<SyncContacts> {
    SyncContacts { account }.once(format!("contacts/{account}"))
}

async fn sync(cx: Cx, job: SyncContacts) -> Result<()> {
    let id = job.account;
    let on = cx.db().unfiltered("looking at contacts").tx(move |tx| Ok::<_, Error>(fetch::usable(tx, id)?.is_some_and(|a| a.contacts))).await?;
    if !on {
        return Ok(());
    }
    let done = with(&cx, id, async |l: &Live| both_ways(&cx, id, l).await).await;
    let works = done.is_ok();
    fetch::part_done(&cx, id, PART, done).await?;
    if works { photos(&cx, id).await } else { Ok(()) }
}
async fn both_ways(cx: &Cx, id: Id<AccountRow>, live: &Live) -> Asked<()> {
    let google = live.contacts()?;
    let groups = google.groups().await?;
    cx.db().unfiltered("the groups of contacts").tx(move |tx| take_groups(tx, id, groups)).await.map_err(failed)?;
    pull(cx, id, google).await?;
    push(cx, id, google).await
}
/// The account, as long as its contacts are wanted.
fn wanted(tx: &Tx<Engage>, id: Id<AccountRow>) -> Result<Option<AccountRow>> {
    Ok(tx.get(&id)?.filter(|a: &AccountRow| a.state != "removing" && a.contacts))
}

/// A group is the same as one here with its name. If either side deletes it, the other keeps it.
fn take_groups(tx: &Tx<Engage>, id: Id<AccountRow>, there: Vec<provider::Group>) -> Result<()> {
    let Some(a) = wanted(tx, id)? else { return Ok(()) };
    for g in tx.all(RemoteGroupRow::query().filter(RemoteGroupRow::ACCOUNT_ID.eq(id)))? {
        if !there.iter().any(|t| t.id == g.remote_id) {
            tx.delete::<RemoteGroupRow>(&(id, g.remote_id))?;
        }
    }
    for g in there {
        let name: String = g.name.chars().filter(|c| !c.is_control()).take(200).collect::<String>().trim().into();
        if name.is_empty() {
            continue;
        }
        let same = || -> Result<Option<Id<ContactGroupRow>>> {
            let all = tx.all(ContactGroupRow::query().filter(ContactGroupRow::OWNER_ID.eq(a.owner_id)))?;
            Ok(all.into_iter().find(|x| x.name.to_lowercase() == name.to_lowercase()).map(|x| x.id))
        };
        let key = (id, g.id.clone());
        if let Some(old) = tx.get::<RemoteGroupRow>(&key)? {
            let group: Option<ContactGroupRow> = tx.get(&old.group_id)?;
            let group_id = match &group {
                // One that was deleted here comes back only if there is another one with its name.
                None => same()?.unwrap_or(old.group_id),
                Some(_) => old.group_id,
            };
            if group.is_some_and(|x| old.name != name && x.name == old.name) {
                tx.edit(&old.group_id, |x: &mut ContactGroupRow| x.name = name.clone())?;
            }
            tx.edit(&key, |r: &mut RemoteGroupRow| (r.name, r.group_id) = (name, group_id))?;
            continue;
        }
        let group_id = match same()? {
            Some(id) => id,
            None => {
                let new = ContactGroupRow { id: Id::new(), owner_id: a.owner_id, name: name.clone() };
                tx.insert(&new)?;
                new.id
            }
        };
        tx.insert(&RemoteGroupRow { account_id: id, remote_id: g.id, group_id, name })?;
    }
    Ok(())
}

// ---- To and from Google ----

/// As it should be there. Groups that Google does not know are only here.
fn to_google(tx: &Tx<Engage>, account: Id<AccountRow>, c: &ContactRow) -> Result<provider::Contact> {
    let mut groups = vec![];
    for g in contacts::groups_of(&Store(tx), c.id)? {
        groups.extend(tx.all(RemoteGroupRow::query().filter(RemoteGroupRow::GROUP_ID.eq(g)).filter(RemoteGroupRow::ACCOUNT_ID.eq(account)))?.into_iter().map(|r| r.remote_id));
    }
    let values = contacts::values_of(&Store(tx), c.id)?.into_iter().map(|v| provider::ContactValue {
        kind: match &*v.kind {
            "email" => ValueKind::Email,
            "phone" => ValueKind::Phone,
            "address" => ValueKind::Address,
            _ => ValueKind::Web,
        },
        label: v.label, value: v.value,
    });
    Ok(sorted(provider::Contact {
        name: c.name.clone(), first_name: c.first_name.clone(), last_name: c.last_name.clone(), company: c.company.clone(), job: c.job.clone(), notes: c.notes.clone(), birthday: c.birthday.clone(), photo: None,
        starred: c.starred, values: values.collect(), groups, edited_at: 0,
    }))
}
fn sorted(mut c: provider::Contact) -> provider::Contact {
    let place = |k: ValueKind| [ValueKind::Email, ValueKind::Phone, ValueKind::Address, ValueKind::Web].iter().position(|x| *x == k);
    c.values.sort_by(|a, b| (place(a.kind), &a.value, &a.label).cmp(&(place(b.kind), &b.value, &b.label)));
    c.groups.sort();
    c.groups.dedup();
    c
}
/// Of the content, without the picture and when it was edited.
fn hash(c: &provider::Contact) -> String {
    text_hash(&sorted(provider::Contact { photo: None, edited_at: 0, ..c.clone() }))
}

/// Writes what Google says, and gives the hash of what is here then.
fn write(tx: &Tx<Engage>, a: &AccountRow, id: Id<ContactRow>, c: &provider::Contact) -> Result<String> {
    let old: Option<ContactRow> = tx.get(&id)?;
    let line = |t: &str, most: usize| t.chars().take(most).collect::<String>();
    let name = [c.name.trim(), c.company.trim(), c.values.first().map_or("", |v| v.value.trim())].into_iter().find(|n| !n.is_empty()).unwrap_or_default();
    let new = ContactRow {
        id, owner_id: a.owner_id, account_id: Some(a.id), source: "account".into(), name: line(name, 500), first_name: line(&c.first_name, 500), last_name: line(&c.last_name, 500), company: line(&c.company, 500),
        job: line(&c.job, 500), notes: line(&c.notes, 100_000), birthday: c.birthday.clone(), photo: old.as_ref().and_then(|o| o.photo), starred: c.starred, edited_at: if c.edited_at > 0 { c.edited_at } else { now() },
    };
    match old {
        Some(_) => drop(tx.edit(&id, |r: &mut ContactRow| *r = new.clone())?),
        None => tx.insert(&new)?,
    }
    let kind = |k| match k {
        ValueKind::Email => "email",
        ValueKind::Phone => "phone",
        ValueKind::Address => "address",
        ValueKind::Web => "web",
    };
    let values = c.values.iter().map(|v| (kind(v.kind).to_string(), v.label.clone(), v.value.clone())).collect();
    write_values(&Store(tx), a.owner_id, id, values)?;
    // Groups that Google does not know stay.
    let mut groups = vec![];
    for g in contacts::groups_of(&Store(tx), id)? {
        if tx.count(RemoteGroupRow::query().filter(RemoteGroupRow::GROUP_ID.eq(g)).filter(RemoteGroupRow::ACCOUNT_ID.eq(a.id)))? == 0 {
            groups.push(g);
        }
    }
    for g in &c.groups {
        if let Some(r) = tx.get::<RemoteGroupRow>(&(a.id, g.clone()))?
            && tx.get::<ContactGroupRow>(&r.group_id)?.is_some()
        {
            groups.push(r.group_id);
        }
    }
    touch_groups(&Store(tx), id, &groups)?;
    Ok(hash(&to_google(tx, a.id, &new)?))
}
fn waits(tx: &Tx<Engage>, id: Id<ContactRow>) -> Result<Option<PushRow>> {
    tx.get(&(CONTACT.to_string(), id.to_string()))
}

// ---- What is new there ----

async fn pull(cx: &Cx, account: Id<AccountRow>, google: &impl Contacts) -> Asked<()> {
    let db = || cx.db().unfiltered("contacts from Google");
    let start = db().tx(move |tx| fetch::cursor(tx, account, PART)).await.map_err(failed)?.and_then(|c| c.cursor);
    let (mut full, mut at, mut seen) = (start.is_none(), start, BTreeSet::new());
    loop {
        let page = match google.changes(at.as_deref()).await {
            Err(ProviderError::CursorGone) if at.is_some() => {
                (full, at, seen) = (true, None, BTreeSet::new());
                continue;
            }
            page => page?,
        };
        let more = page.more && at.as_ref() != Some(&page.cursor);
        if full {
            seen.extend(page.items.iter().filter_map(|i| if let Item::Saved(r) = i { Some(r.id.clone()) } else { None }));
        }
        for some in page.items.chunks(200) {
            let some = some.to_vec();
            db().tx(move |tx| {
                let Some(a) = wanted(tx, account)? else { return Ok(()) };
                some.into_iter().try_for_each(|i| match i {
                    Item::Saved(r) => take(tx, &a, r),
                    Item::Gone(id) => gone(tx, &a, &id),
                })
            }).await.map_err(failed)?;
        }
        at = Some(page.cursor);
        if !more {
            break;
        }
    }
    db().tx(move |tx| {
        let Some(a) = wanted(tx, account)? else { return Ok(()) };
        if full {
            for r in tx.all(RemoteContactRow::query().filter(RemoteContactRow::ACCOUNT_ID.eq(account)))? {
                if !seen.contains(&r.remote_id) {
                    gone(tx, &a, &r.remote_id)?;
                }
            }
        }
        fetch::change(tx, account, PART, |c| c.cursor = at)
    }).await.map_err(failed)
}
fn take(tx: &Tx<Engage>, a: &AccountRow, r: Remote<provider::Contact>) -> Result<()> {
    let key = (a.id, r.id.clone());
    let known = tx.get::<RemoteContactRow>(&key)?;
    if known.as_ref().is_some_and(|k| k.version == r.etag) {
        return Ok(());
    }
    let deleted = (NO_CONTACT.to_string(), format!("{}/{}", a.id, r.id));
    if let Some(p) = tx.get::<PushRow>(&deleted)? {
        if r.item.edited_at <= p.at {
            return Ok(());
        }
        tx.delete::<PushRow>(&deleted)?;
    }
    let theirs = hash(&r.item);
    let id = match &known {
        Some(k) => k.contact_id,
        None => match ours(tx, a, &theirs)? {
            // It was made by us, but the answer got lost.
            Some(id) => {
                tx.edit(&(CONTACT.to_string(), id.to_string()), |p: &mut PushRow| (p.began, p.remote_id) = (false, String::new()))?;
                id
            }
            None => Id::new(),
        },
    };
    let mut note = RemoteContactRow { account_id: a.id, remote_id: r.id, contact_id: id, version: r.etag, hash: known.as_ref().map(|k| k.hash.clone()).unwrap_or_default(), photo: None, new_photo: None };
    let (was, waiting) = known.as_ref().map_or((None, None), |k| (k.photo.clone(), k.new_photo.clone()));
    note.new_photo = if r.item.photo == was { waiting.filter(|_| r.item.photo.is_none()) } else { r.item.photo.clone() };
    note.photo = was;
    let there = tx.get::<ContactRow>(&id)?;
    // Ours is sent with the new version, as in `google_calendar`.
    let keeps_ours = there.is_some() && waits(tx, id)?.is_some_and(|p| known.as_ref().is_none_or(|k| k.hash == theirs) || p.at > r.item.edited_at);
    if !keeps_ours {
        outbox::drop_row(tx, CONTACT, id)?;
        write(tx, a, id, &r.item)?;
        note.hash = theirs;
    }
    match known {
        Some(_) => tx.edit(&key, |k: &mut RemoteContactRow| *k = note).map(drop),
        None => tx.insert(&note),
    }
}
/// The contact that was handed over with this content, if its answer got lost.
fn ours(tx: &Tx<Engage>, a: &AccountRow, hash: &str) -> Result<Option<Id<ContactRow>>> {
    let began = PushRow::query().filter(PushRow::ACCOUNT_ID.eq(a.id)).filter(PushRow::WHAT.eq(CONTACT)).filter(PushRow::BEGAN.eq(true)).filter(PushRow::REMOTE_ID.eq(hash));
    Ok(tx.first(began)?.and_then(|p| p.id.parse().ok()))
}
fn gone(tx: &Tx<Engage>, a: &AccountRow, remote: &str) -> Result<()> {
    outbox::drop_row(tx, NO_CONTACT, format!("{}/{remote}", a.id))?;
    let Some(k) = tx.get::<RemoteContactRow>(&(a.id, remote.to_string()))? else { return Ok(()) };
    tx.delete::<RemoteContactRow>(&(k.account_id, k.remote_id))?;
    // One that was changed here meanwhile is made again.
    if waits(tx, k.contact_id)?.is_none() && tx.get::<ContactRow>(&k.contact_id)?.is_some() {
        tx.delete::<ContactRow>(&k.contact_id)?;
    }
    Ok(())
}

// ---- What was changed here ----

async fn push(cx: &Cx, account: Id<AccountRow>, google: &impl Contacts) -> Asked<()> {
    let due = cx.db().unfiltered("changes for Google").tx(move |tx| {
        let mut all = outbox::due(tx, account, CONTACT)?;
        all.extend(outbox::due(tx, account, NO_CONTACT)?);
        Ok::<_, Error>(all)
    }).await.map_err(failed)?;
    let started = Instant::now();
    let (mut works, mut no, mut problem, mut broken) = (false, false, None, vec![]);
    for p in due {
        if started.elapsed() > LONG {
            return cx.enqueue(job(account)).await.map_err(failed);
        }
        let done = if p.what == CONTACT { push_contact(cx, account, google, &p).await } else { push_gone(cx, google, &p).await };
        match done {
            Ok(()) => works = true,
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
async fn push_contact(cx: &Cx, account: Id<AccountRow>, google: &impl Contacts, p: &PushRow) -> Asked<()> {
    let db = || cx.db().unfiltered("a contact for Google");
    for _ in 0..4 {
        let this = p.clone();
        let next = db().tx(move |tx| {
            let row = tx.get::<PushRow>(&(this.what.clone(), this.id.clone()))?;
            let c = this.id.parse::<Id<ContactRow>>().ok().map(|id| tx.get(&id)).transpose()?.flatten().filter(|c: &ContactRow| c.account_id == Some(account));
            let (Some(p), Some(c)) = (row, c) else {
                outbox::drop_row(tx, CONTACT, &this.id)?;
                return Ok(None);
            };
            let there = to_google(tx, account, &c)?;
            let known = tx.first(RemoteContactRow::query().filter(RemoteContactRow::CONTACT_ID.eq(c.id)).filter(RemoteContactRow::ACCOUNT_ID.eq(account)))?;
            let hash = hash(&there);
            if known.as_ref().is_some_and(|k| k.hash == hash) {
                outbox::sent(tx, &p)?;
                return Ok(None);
            }
            if known.is_none() {
                tx.edit(&(p.what.clone(), p.id.clone()), |p: &mut PushRow| (p.began, p.remote_id) = (true, hash))?;
            }
            Ok::<_, Error>(Some((p, c.id, there, known)))
        }).await.map_err(failed)?;
        let Some((p, id, contact, known)) = next else { return Ok(()) };
        let done = match &known {
            Some(k) => match google.change(&k.remote_id, Some(&k.version), &contact).await {
                Err(e @ (ProviderError::Changed | ProviderError::Refused { .. })) => {
                    let now_there = google.get(&k.remote_id).await?;
                    if now_there.is_some() && e != ProviderError::Changed {
                        return Err(e);
                    }
                    let remote = k.remote_id.clone();
                    db().tx(move |tx| {
                        let Some(a) = wanted(tx, account)? else { return Ok(()) };
                        match now_there {
                            Some(r) => take(tx, &a, r),
                            None => gone(tx, &a, &remote),
                        }
                    }).await.map_err(failed)?;
                    continue;
                }
                r => r?,
            },
            None => match google.insert(&contact).await {
                // It has not been made, for sure.
                Err(e) if !matches!(e, ProviderError::Connection { .. }) => {
                    let key = (p.what.clone(), p.id.clone());
                    db().tx(move |tx| {
                        if tx.get::<PushRow>(&key)?.is_some() {
                            tx.edit(&key, |p: &mut PushRow| (p.began, p.remote_id) = (false, String::new()))?;
                        }
                        Ok::<_, Error>(())
                    }).await.map_err(failed)?;
                    return Err(e);
                }
                r => r?,
            },
        };
        return db().tx(move |tx| {
            let Some(a) = wanted(tx, account)? else { return Ok(()) };
            let Some(c) = tx.get::<ContactRow>(&id)? else {
                // Deleted meanwhile, when nobody knew its id there.
                return if known.is_none() { outbox::contact_left(tx, account, &done.id) } else { Ok(()) };
            };
            let hash = hash(&done.item);
            if outbox::sent(tx, &p)? {
                write(tx, &a, id, &provider::Contact { edited_at: c.edited_at, ..done.item })?;
            }
            let key = (account, done.id);
            match tx.get::<RemoteContactRow>(&key)? {
                Some(_) => tx.edit(&key, |k: &mut RemoteContactRow| (k.version, k.hash) = (done.etag, hash)).map(drop),
                None => tx.insert(&RemoteContactRow { account_id: account, remote_id: key.1, contact_id: id, version: done.etag, hash, photo: None, new_photo: None }),
            }
        }).await.map_err(failed);
    }
    let p = p.clone();
    db().tx(move |tx| outbox::wait(tx, &p)).await.map_err(failed)
}
async fn push_gone(cx: &Cx, google: &impl Contacts, p: &PushRow) -> Asked<()> {
    google.delete(&p.remote_id).await?;
    let p = p.clone();
    cx.db().unfiltered("a deleted contact for Google").tx(move |tx| outbox::sent(tx, &p)).await.map(drop).map_err(failed)
}
/// The contact is again what it is there, and the user is told. A new one stays, only here.
async fn refused(cx: &Cx, account: Id<AccountRow>, google: &impl Contacts, p: PushRow, why: String) -> Asked<()> {
    info!(account = %account, "Google does not take a change of a contact");
    let db = || cx.db().unfiltered("a change that Google does not take");
    let id = p.id.parse::<Id<ContactRow>>().ok().filter(|_| p.what == CONTACT);
    let known: Option<RemoteContactRow> = db().tx(move |tx| Ok::<_, Error>(id.map(|c| tx.first(RemoteContactRow::query().filter(RemoteContactRow::CONTACT_ID.eq(c)))).transpose()?.flatten())).await.map_err(failed)?;
    let known = known.map(|k| k.remote_id);
    let remote = known.or(Some(p.remote_id.clone()).filter(|_| p.what == NO_CONTACT));
    let now_there = match &remote {
        Some(r) => google.get(r).await?,
        None => None,
    };
    db().tx(move |tx| {
        outbox::drop_row(tx, &p.what, &p.id)?;
        let c = id.map(|c| tx.get::<ContactRow>(&c)).transpose()?.flatten();
        if let Some((a, remote)) = wanted(tx, account)?.zip(remote) {
            let key = (account, remote);
            if tx.get::<RemoteContactRow>(&key)?.is_some() {
                tx.edit(&key, |k: &mut RemoteContactRow| k.version = "?".into())?;
            }
            match now_there {
                Some(r) => take(tx, &a, r)?,
                None => gone(tx, &a, &key.1)?,
            }
        }
        let what = c.map(|c| c.name).filter(|n| !n.is_empty()).map_or("a contact".into(), |n| format!("“{}”", n.chars().take(80).collect::<String>()));
        note_refused(tx, account, PART, &format!("Google did not take a change of {what}: {why}"))
    }).await.map_err(failed)
}

// ---- Pictures ----

/// They come after everything else, and one that is missing is no problem.
async fn photos(cx: &Cx, account: Id<AccountRow>) -> Result<()> {
    let db = || cx.db().unfiltered("pictures of contacts");
    let began = Instant::now();
    let all = db().all(RemoteContactRow::query().filter(RemoteContactRow::ACCOUNT_ID.eq(account)).filter(RemoteContactRow::NEW_PHOTO.is_not_null()).limit(PHOTOS)).await?;
    for r in all {
        if began.elapsed() > LONG / 2 {
            break;
        }
        let Some(url) = r.new_photo.clone() else { continue };
        let bytes = tokio::time::timeout(Duration::from_secs(30), load(cx, &url)).await.ok().and_then(Result::ok).filter(|b| picture(b).is_some());
        let (key, file) = ((r.account_id, r.remote_id.clone()), bytes.as_ref().map(|_| FileId::new()));
        let c = db().tx(move |tx| {
            let c = tx.get::<ContactRow>(&r.contact_id)?;
            if tx.get::<RemoteContactRow>(&key)?.is_none_or(|k| k.new_photo != r.new_photo) {
                return Ok(None);
            }
            tx.edit(&key, |k: &mut RemoteContactRow| (k.photo, k.new_photo) = (k.new_photo.take(), None))?;
            match c {
                Some(c) if file.is_some() => tx.edit(&c.id, |c: &mut ContactRow| c.photo = file).map(Some),
                _ => Ok::<_, Error>(None),
            }
        }).await?;
        if let (Some(c), Some(bytes), Some(file)) = (c, bytes, file) {
            let kind = picture(&bytes).unwrap_or("image/jpeg");
            if let Err(e) = save(cx, &c, file, kind, bytes).await {
                warn!(contact = %c.id, "a picture was not saved: {}", e.code);
                db().tx(move |tx| {
                    if tx.get::<ContactRow>(&c.id)?.is_some_and(|c| c.photo == Some(file)) {
                        tx.edit(&c.id, |c: &mut ContactRow| c.photo = None)?;
                    }
                    Ok::<_, Error>(())
                }).await?;
            }
        }
    }
    Ok(())
}
