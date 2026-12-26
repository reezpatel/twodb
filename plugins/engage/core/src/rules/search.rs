//! Search over mail, and what `calendar`, `contacts` and `sms` find.
use super::{contacts, events, is_bin, ours, preference_id, read_token, sms, store::Rows, threads::{self, Wanted}, token};
use crate::mail::{Query as Asked, search_words};
use engage_api::*;
use std::collections::{BTreeSet, HashMap};
use twodb_contract::{Query, prelude::*};

type M = MessageRow;

/// A search that goes on in steps, so that a server can answer others in between. When it takes too long, [`found`](Self::found)
/// gives what it has and where to go on.
pub struct Looking {
    count: usize,
    done: Found,
    mail: Option<Mail>,
}
struct Mail {
    asked: Asked,
    words: String,
    /// `None`: all.
    accounts: Option<Vec<Id<AccountRow>>>,
    labels: Vec<Id<LabelRow>>,
    /// Where this page begins.
    start: Option<(i64, Id<M>)>,
    place: Option<(i64, Id<M>)>,
    /// Conversations that were found.
    seen: BTreeSet<Id<ThreadRow>>,
    step: u32,
    /// Without words and days, there is no need to look at the mails.
    by_thread: bool,
    ends: bool,
}

impl Looking {
    /// Events, contacts and SMS are found at once, and only for the first page.
    pub fn begin(s: &impl Rows, r: Search) -> Result<Looking> {
        let count = r.count.clamp(1, 200);
        let has = |k: &str| r.kinds.iter().any(|x| x == k);
        let all = |k: &str| has(k) && r.after.is_none();
        let zone = s.get(&preference_id(s.user()?))?.map_or("UTC".into(), |p: PreferenceRow| p.time_zone);
        let done = Found {
            threads: vec![],
            events: if all("events") { events::search(s, &r.text, count)? } else { vec![] },
            contacts: if all("contacts") { contacts::search(s, &r.text, count)? } else { vec![] },
            sms: if all("sms") { sms::search(s, &r.text, count)? } else { vec![] },
            next: None,
        };
        let asked = search_words(&r.text, &zone);
        let mail = if has("mail") && !asked.is_empty() { Mail::begin(s, asked, r.after.as_deref())? } else { None };
        Ok(Looking { count: count as usize, done, mail })
    }
    /// Looks at some more. False if there is nothing more to do.
    pub fn step(&mut self, s: &impl Rows) -> Result<bool> {
        let Some(m) = &mut self.mail else { return Ok(false) };
        let left = self.count - self.done.threads.len();
        self.done.threads.extend(if m.by_thread { m.look_at_threads(s, left)? } else { m.look_at_mails(s, left).map_err(ours)? });
        if m.ends {
            self.mail = None;
        }
        Ok(self.mail.is_some() && self.done.threads.len() < self.count)
    }
    pub fn found(self) -> Found {
        let next = self.mail.and_then(|m| m.place).map(|(at, id)| token(at, id));
        Found { next, ..self.done }
    }
}
pub fn search(s: &impl Rows, r: Search) -> Result<Found> {
    let mut l = Looking::begin(s, r)?;
    while l.step(s)? {}
    Ok(l.found())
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
pub fn has_unwanted(s: &impl Rows, m: &M, q: &Asked) -> Result<bool> {
    let mut not = q.words.iter().filter(|w| w.not).map(|w| w.text.to_lowercase()).peekable();
    if not.peek().is_none() {
        return Ok(false);
    }
    let text = s.get::<MessageBodyRow>(&m.id)?.map(|b| b.text).unwrap_or_default();
    let people: Vec<_> = std::iter::once(&m.sender.0).chain(&m.recipients.0).chain(&m.cc.0).map(|p| format!("{} {}", p.name, p.address)).collect();
    let all = format!("{} {} {text}", m.subject, people.join(" ")).to_lowercase();
    Ok(not.any(|w| all.contains(&w)))
}
/// Whether the conversation is one of those that are wanted.
pub fn in_place(s: &impl Rows, m: Option<&M>, t: &ThreadRow, q: &Asked, labels: &[Id<LabelRow>]) -> Result<bool> {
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
        if s.get::<ThreadLabelRow>(&(t.id, *l))?.is_none() {
            return Ok(false);
        }
    }
    Ok(match m {
        Some(m) if q.has_file => threads::has_files(s, m.id)?,
        _ => !q.has_file || t.has_files,
    })
}

impl Mail {
    /// `None` if nothing can be found.
    fn begin(s: &impl Rows, asked: Asked, after: Option<&str>) -> Result<Option<Mail>> {
        let (accounts, all) = threads::accounts(s)?;
        let known = s.all(LabelRow::query())?;
        let mut labels = vec![];
        for n in &asked.label {
            let Some(l) = known.iter().find(|l| l.name.to_lowercase() == n.to_lowercase()) else { return Ok(None) };
            labels.push(l.id);
        }
        if accounts.is_empty() {
            return Ok(None);
        }
        let words = words(&asked);
        let by_thread = words.is_empty() && asked.words.is_empty() && asked.before.is_none() && asked.after.is_none();
        let start = after.map(read_token::<M>).transpose()?;
        if !by_thread && words.is_empty() && !asked.words.iter().all(|w| w.not) {
            return Ok(None);
        }
        Ok(Some(Mail { asked, words, accounts: (!all).then_some(accounts), labels, start, place: start, seen: BTreeSet::new(), step: 200, by_thread, ends: false }))
    }
    fn base(&self, user: UserId) -> Query<M> {
        let mut m = M::query().filter(M::OWNER_ID.eq(user));
        if !self.words.is_empty() {
            m = m.search(self.words.clone());
        }
        if let Some(b) = self.asked.before {
            m = m.filter(M::AT.lt(b));
        }
        if let Some(a) = self.asked.after {
            m = m.filter(M::AT.ge(a));
        }
        match &self.accounts {
            Some(some) => m.filter(M::ACCOUNT_ID.is_in(some.iter().copied())),
            None => m,
        }
    }
    fn look_at_mails(&mut self, s: &impl Rows, left: usize) -> Result<Vec<ThreadInfo>> {
        let user = s.user()?;
        let mut next = self.base(user).order(M::AT.desc()).limit(self.step);
        if let Some((at, id)) = self.place {
            next = next.filter(M::AT.le(at)).filter(M::AT.lt(at).or(M::ID.gt(id)));
        }
        let rows = s.all(next)?;
        let mut ends = rows.len() < self.step as usize;
        let mut known: HashMap<Id<ThreadRow>, Option<ThreadRow>> = HashMap::new();
        let mut hits: Vec<(M, ThreadRow)> = vec![];
        let mut last = rows.last().map(|m| (m.at, m.id));
        let mut good = |m: &M| -> Result<Option<ThreadRow>> {
            if !fits(m, &self.asked) || has_unwanted(s, m, &self.asked)? {
                return Ok(None);
            }
            if !known.contains_key(&m.thread_id) {
                known.insert(m.thread_id, threads::one(s, m.thread_id)?);
            }
            let Some(t) = known[&m.thread_id].clone() else { return Ok(None) };
            Ok(if in_place(s, Some(m), &t, &self.asked, &self.labels)? { Some(t) } else { None })
        };
        // A conversation is shown where its newest hit is. On a later page, it may have been there already.
        let mut newer: Vec<Id<M>> = vec![];
        for m in rows {
            if self.seen.contains(&m.thread_id) || hits.iter().any(|h| h.1.id == m.thread_id) {
                continue;
            }
            let Some(t) = good(&m)? else { continue };
            if hits.len() == left {
                // There is at least one more. The next page begins after the last one that is shown.
                last = hits.last().map(|h| (h.0.at, h.0.id));
                ends = false;
                break;
            }
            if let Some((at, id)) = self.start {
                let all = s.all(M::query().filter(M::OWNER_ID.eq(user)).filter(M::THREAD_ID.eq(t.id)).filter(M::AT.ge(at)))?;
                newer.extend(all.iter().filter(|m| m.at > at || m.id <= id).map(|m| m.id));
            }
            hits.push((m, t));
        }
        let mut shown_before = BTreeSet::new();
        for some in newer.chunks(500) {
            for m in s.all(self.base(user).filter(M::ID.is_in(some.iter().copied())))? {
                if good(&m)?.is_some() {
                    shown_before.insert(m.thread_id);
                }
            }
        }
        self.seen.extend(hits.iter().map(|h| h.1.id));
        self.place = last.or(self.place);
        self.ends = ends;
        self.step = (self.step * 2).min(2000);
        hits.into_iter().filter(|h| !shown_before.contains(&h.1.id)).map(|h| threads::info(s, h.1)).collect()
    }
    fn look_at_threads(&mut self, s: &impl Rows, left: usize) -> Result<Vec<ThreadInfo>> {
        let view = match self.asked.place.as_deref() {
            None => "all",
            Some("all") => "everywhere",
            Some(p) => p,
        };
        // One mail in the trash does not make a conversation there, so it is not found this way.
        let w = Wanted { view, accounts: self.accounts.as_deref(), label: self.labels.first().copied(), unread_only: false };
        // The places here are those of conversations.
        let from = self.place.map(|(at, id)| (at, Id::from_bytes(id.to_bytes())));
        let rows = threads::page(s, &w, from, 500)?;
        let mut ends = rows.len() < 500;
        let mut last = rows.last().map(|t| (t.last_at, t.id));
        let mut hits: Vec<ThreadRow> = vec![];
        for t in rows {
            if !in_place(s, None, &t, &self.asked, &self.labels)? {
                continue;
            }
            if hits.len() == left {
                last = hits.last().map(|t| (t.last_at, t.id));
                ends = false;
                break;
            }
            hits.push(t);
        }
        self.place = last.map(|(at, id)| (at, Id::from_bytes(id.to_bytes()))).or(self.place);
        self.ends = ends;
        hits.into_iter().map(|t| threads::info(s, t)).collect()
    }
}
