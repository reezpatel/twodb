//! Search over mail, and what `calendar`, `contacts` and `sms` find.
use crate::{Cx, Engage, contacts, events, ours, read_token, receive::is_bin, sms, threads::{self, Wanted}, token};
use engage_api::*;
use engage_core::mail::{Query as Asked, search_words};
use std::{collections::{BTreeSet, HashMap}, time::Instant};
use twodb_sdk::{Query, prelude::*};

type M = MessageRow;
/// Then it gives what it has, and where to go on.
const LONG: Duration = Duration::from_secs(4);

pub async fn search(cx: Cx, r: Search) -> Result<Found> {
    let count = r.count.clamp(1, 200);
    let has = |k: &str| r.kinds.iter().any(|x| x == k);
    let text = r.text.clone();
    let (events, contacts, sms, again) = (has("events"), has("contacts"), has("sms"), r.after.is_some());
    let (zone, events, contacts, sms) = cx
        .db()
        .tx(move |tx| {
            let zone = tx.get(&crate::order::preference_id(tx.user()?))?.map_or("UTC".into(), |p: PreferenceRow| p.time_zone);
            let all = |yes| yes && !again;
            Ok::<_, Error>((
                zone,
                if all(events) { events::search(tx, &text, count)? } else { vec![] },
                if all(contacts) { contacts::search(tx, &text, count)? } else { vec![] },
                if all(sms) { sms::search(tx, &text, count)? } else { vec![] },
            ))
        })
        .await?;
    let asked = search_words(&r.text, &zone);
    let (threads, next) = if has("mail") && !asked.is_empty() { mail(&cx, asked, r.after, count as usize).await? } else { (vec![], None) };
    Ok(Found { threads, events, contacts, sms, next })
}

/// Words for the search table. A word finds others that begin with it.
fn words(q: &Asked) -> String {
    let quoted = |t: &str| format!("\"{}\"", t.replace('"', " "));
    let word = |t: &String| quoted(t) + "*";
    let typed = q.words.iter().filter(|w| !w.not).map(|w| if w.exact { quoted(&w.text) } else { word(&w.text) });
    typed.chain(q.from.iter().chain(&q.to).chain(&q.subject).map(word)).collect::<Vec<_>>().join(" ")
}
/// What the search table does not know: in which part of the mail the words are.
fn fits(m: &M, q: &Asked) -> bool {
    let is = |p: &Person, word: &str| p.name.to_lowercase().contains(word) || p.address.to_lowercase().contains(word);
    q.from.iter().all(|w| is(&m.sender.0, w))
        && q.to.iter().all(|w| m.recipients.0.iter().chain(&m.cc.0).chain(&m.bcc.0).any(|p| is(p, w)))
        && q.subject.iter().all(|w| m.subject.to_lowercase().contains(w))
}
fn has_unwanted(tx: &Tx<Engage>, m: &M, q: &Asked) -> Result<bool> {
    let mut not = q.words.iter().filter(|w| w.not).map(|w| w.text.to_lowercase()).peekable();
    if not.peek().is_none() {
        return Ok(false);
    }
    let text = tx.get::<MessageBodyRow>(&m.id)?.map(|b| b.text).unwrap_or_default();
    let people: Vec<_> = std::iter::once(&m.sender.0).chain(&m.recipients.0).chain(&m.cc.0).map(|p| format!("{} {}", p.name, p.address)).collect();
    let all = format!("{} {} {text}", m.subject, people.join(" ")).to_lowercase();
    Ok(not.any(|w| all.contains(&w)))
}
/// Whether the conversation is one of those that are wanted.
fn in_place(tx: &Tx<Engage>, m: Option<&M>, t: &ThreadRow, q: &Asked, labels: &[Id<LabelRow>]) -> Result<bool> {
    let trashed = m.is_some_and(|m| m.trashed);
    let place = match q.place.as_deref() {
        None => !is_bin(&t.place) && !trashed,
        Some("all") => true,
        Some("sent") => !is_bin(&t.place) && !trashed && m.map_or(t.has_sent, |m| m.direction == "out"),
        Some("trash") => t.place == "trash" || trashed,
        Some(p) => t.place == p && !trashed,
    };
    if !place {
        return Ok(false);
    }
    for l in labels {
        if tx.get::<ThreadLabelRow>(&(t.id, *l))?.is_none() {
            return Ok(false);
        }
    }
    Ok(match m {
        Some(m) if q.has_file => crate::receive::has_files(tx, m.id)?,
        _ => !q.has_file || t.has_files,
    })
}

async fn mail(cx: &Cx, q: Asked, after: Option<String>, count: usize) -> Result<(Vec<ThreadInfo>, Option<String>)> {
    let names = q.label.clone();
    let found = cx
        .db()
        .tx(move |tx| {
            let (accounts, all) = threads::accounts(tx)?;
            let known = tx.all(LabelRow::query())?;
            let mut labels = vec![];
            for n in &names {
                let Some(l) = known.iter().find(|l| l.name.to_lowercase() == n.to_lowercase()) else { return Ok(None) };
                labels.push(l.id);
            }
            Ok::<_, Error>(Some((accounts, all, labels)).filter(|f| !f.0.is_empty()))
        })
        .await?;
    let Some((accounts, all, labels)) = found else { return Ok((vec![], None)) };
    let accounts = (!all).then_some(accounts);
    let words = words(&q);
    let by_mail = !words.is_empty() || !q.words.is_empty() || q.before.is_some() || q.after.is_some();
    let start = after.as_deref().map(|a| read_token::<M>(a)).transpose()?;
    if !by_mail {
        return by_thread(cx, q, labels, accounts, start.map(|(at, id)| (at, Id::from_bytes(id.to_bytes()))), count).await;
    }
    if words.is_empty() && !q.words.iter().all(|w| w.not) {
        return Ok((vec![], None));
    }

    let began = Instant::now();
    let (mut place, mut found, mut seen, mut step) = (start, vec![], BTreeSet::new(), 200u32);
    loop {
        let (q, words, accounts, labels, from, before_this) = (q.clone(), words.clone(), accounts.clone(), labels.clone(), place, seen.clone());
        let left = count - found.len();
        let (new, last, ends) = cx
            .db()
            .tx(move |tx| {
                let user = tx.user()?;
                let base = || -> Query<M> {
                    let mut m = M::query().filter(M::OWNER_ID.eq(user));
                    if !words.is_empty() {
                        m = m.search(words.clone());
                    }
                    if let Some(b) = q.before {
                        m = m.filter(M::AT.lt(b));
                    }
                    if let Some(a) = q.after {
                        m = m.filter(M::AT.ge(a));
                    }
                    match &accounts {
                        Some(some) => m.filter(M::ACCOUNT_ID.is_in(some.iter().copied())),
                        None => m,
                    }
                };
                let older = |m: Query<M>, (at, id): (i64, Id<M>)| m.filter(M::AT.le(at)).filter(M::AT.lt(at).or(M::ID.gt(id)));
                let mut next = base().order(M::AT.desc()).limit(step);
                if let Some(from) = from {
                    next = older(next, from);
                }
                let rows = tx.all(next)?;
                let ends = rows.len() < step as usize;
                let mut known: HashMap<Id<ThreadRow>, Option<ThreadRow>> = HashMap::new();
                let mut hits: Vec<(M, ThreadRow)> = vec![];
                let mut last = rows.last().map(|m| (m.at, m.id));
                let mut good = |tx: &Tx<Engage>, m: &M| -> Result<Option<ThreadRow>> {
                    if !fits(m, &q) || has_unwanted(tx, m, &q)? {
                        return Ok(None);
                    }
                    if !known.contains_key(&m.thread_id) {
                        known.insert(m.thread_id, tx.get(&m.thread_id)?);
                    }
                    let Some(t) = known[&m.thread_id].clone() else { return Ok(None) };
                    Ok(if in_place(tx, Some(m), &t, &q, &labels)? { Some(t) } else { None })
                };
                // A conversation is shown where its newest hit is. On a later page, it may have been there already.
                let mut newer: Vec<Id<M>> = vec![];
                let mut stopped = false;
                for m in rows {
                    if before_this.contains(&m.thread_id.to_string()) || hits.iter().any(|h| h.1.id == m.thread_id) {
                        continue;
                    }
                    let Some(t) = good(tx, &m)? else { continue };
                    if hits.len() == left {
                        // There is at least one more. The next page begins after the last one that is shown.
                        last = hits.last().map(|h| (h.0.at, h.0.id));
                        stopped = true;
                        break;
                    }
                    if let Some((at, id)) = start {
                        let all = tx.all(M::query().filter(M::OWNER_ID.eq(user)).filter(M::THREAD_ID.eq(t.id)).filter(M::AT.ge(at)))?;
                        newer.extend(all.iter().filter(|m| m.at > at || m.id <= id).map(|m| m.id));
                    }
                    hits.push((m, t));
                }
                let mut shown_before = BTreeSet::new();
                for some in newer.chunks(500) {
                    for m in tx.all(base().filter(M::ID.is_in(some.iter().copied())))? {
                        if good(tx, &m)?.is_some() {
                            shown_before.insert(m.thread_id.to_string());
                        }
                    }
                }
                let ids: Vec<_> = hits.iter().map(|h| h.1.id.to_string()).collect();
                let infos = hits.into_iter().filter(|h| !shown_before.contains(&h.1.id.to_string())).map(|h| threads::info(tx, h.1)).collect::<Result<Vec<_>>>()?;
                Ok::<_, Error>(((ids, infos), last, ends && !stopped))
            })
            .await
            .map_err(ours)?;
        seen.extend(new.0);
        found.extend(new.1);
        place = last.or(place);
        if ends {
            return Ok((found, None));
        }
        if found.len() >= count || began.elapsed() > LONG {
            return Ok((found, place.map(|(at, id)| token(at, id))));
        }
        step = (step * 2).min(2000);
    }
}

/// Without words and days, there is no need to look at the mails.
async fn by_thread(cx: &Cx, q: Asked, labels: Vec<Id<LabelRow>>, accounts: Option<Vec<Id<AccountRow>>>, start: Option<(i64, Id<ThreadRow>)>, count: usize) -> Result<(Vec<ThreadInfo>, Option<String>)> {
    let began = Instant::now();
    let (mut place, mut found) = (start, vec![]);
    loop {
        let (q, labels, accounts, from) = (q.clone(), labels.clone(), accounts.clone(), place);
        let left = count - found.len();
        let (new, last, ends) = cx
            .db()
            .tx(move |tx| {
                let view = match q.place.as_deref() {
                    None => "all",
                    Some("all") => "everywhere",
                    Some(p) => p,
                };
                // One mail in the trash does not make a conversation there, so it is not found this way.
                let w = Wanted { view, accounts: accounts.as_deref(), label: labels.first().copied(), unread_only: false };
                let rows = threads::page(tx, &w, from, 500)?;
                let mut ends = rows.len() < 500;
                let mut last = rows.last().map(|t| (t.last_at, t.id));
                let mut hits: Vec<ThreadRow> = vec![];
                for t in rows {
                    if !in_place(tx, None, &t, &q, &labels)? {
                        continue;
                    }
                    if hits.len() == left {
                        last = hits.last().map(|t| (t.last_at, t.id));
                        ends = false;
                        break;
                    }
                    hits.push(t);
                }
                Ok::<_, Error>((hits.into_iter().map(|t| threads::info(tx, t)).collect::<Result<Vec<_>>>()?, last, ends))
            })
            .await?;
        found.extend(new);
        place = last.or(place);
        if ends {
            return Ok((found, None));
        }
        if found.len() >= count || began.elapsed() > LONG {
            return Ok((found, place.map(|(at, id)| token(at, id))));
        }
    }
}
