use super::Person;
use std::collections::BTreeSet;

const DAYS_30: i64 = 30 * 86_400_000;
const MAX_IDS: usize = 100;

/// What decides to which conversation a mail belongs.
#[derive(Debug, Clone, Default)]
pub struct Head<'a> {
    pub header_id: &'a str,
    pub in_reply_to: &'a [String],
    pub references: &'a [String],
    pub subject: &'a str,
    /// Sender, recipients and cc.
    pub people: Vec<&'a Person>,
    pub at: i64,
}
/// Looks into the conversations of one account.
pub trait Threads {
    type Id: Clone + PartialEq;
    type Error;
    /// Conversations in which one of these ids was remembered, see [`Placed::remember`], and the id.
    fn with_ids(&mut self, ids: &[&str]) -> Result<Vec<(String, Self::Id)>, Self::Error>;
    /// Those with this [`plain_subject`] that have a mail between the two times.
    fn with_subject(&mut self, subject: &str, from: i64, until: i64) -> Result<Vec<Near<Self::Id>>, Self::Error>;
}
#[derive(Debug, Clone)]
pub struct Near<Id> {
    pub thread: Id,
    /// Of its mail that is nearest in time.
    pub at: i64,
    /// Sender, recipients and cc of that mail.
    pub people: Vec<Person>,
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Placed<Id> {
    /// `None`: a new one.
    pub thread: Option<Id>,
    /// This mail shows that these belong to `thread` too. Move their mails there.
    pub joins: Vec<Id>,
    /// Save these ids with the conversation. Old mail comes from new to old, so an answer is often here
    /// before the mail it answers, and only the ids it mentions connect the two.
    pub remember: Vec<String>,
}

/// By the ids a mail mentions. Without a result: same subject, same people, and less than 30 days between.
pub fn place<T: Threads>(mail: &Head, threads: &mut T) -> Result<Placed<T::Id>, T::Error> {
    // The nearest first: what it answers, then the newest reference.
    let mut ids: Vec<&str> = vec![];
    let all = mail.in_reply_to.iter().chain(mail.references.iter().rev()).map(String::as_str);
    for id in std::iter::once(mail.header_id).chain(all).filter(|i| !i.is_empty()) {
        if ids.len() < MAX_IDS && !ids.contains(&id) {
            ids.push(id);
        }
    }
    let mut found = threads.with_ids(&ids)?;
    found.sort_by_key(|(id, _)| ids.iter().position(|i| i == id));
    let mut known: Vec<T::Id> = vec![];
    for (_, thread) in found {
        if !known.contains(&thread) {
            known.push(thread);
        }
    }
    let remember = ids.iter().map(|i| i.to_string()).collect();
    if known.is_empty() {
        let thread = by_subject(mail, threads)?;
        return Ok(Placed { thread, joins: vec![], remember });
    }
    let thread = known.remove(0);
    Ok(Placed { thread: Some(thread), joins: known, remember })
}
fn by_subject<T: Threads>(mail: &Head, threads: &mut T) -> Result<Option<T::Id>, T::Error> {
    let subject = plain_subject(mail.subject);
    let people: BTreeSet<String> = mail.people.iter().map(|p| p.plain()).filter(|a| !a.is_empty()).collect();
    if subject.is_empty() || people.is_empty() {
        return Ok(None);
    }
    let mut near = threads.with_subject(&subject, mail.at.saturating_sub(DAYS_30), mail.at.saturating_add(DAYS_30))?;
    near.retain(|n| n.at.abs_diff(mail.at) < DAYS_30 as u64 && n.people.iter().map(Person::plain).filter(|a| !a.is_empty()).collect::<BTreeSet<_>>() == people);
    Ok(near.into_iter().min_by_key(|n| n.at.abs_diff(mail.at)).map(|n| n.thread))
}

const PREFIXES: &[&str] = &[
    "re", "fw", "fwd", "aw", "wg", "sv", "vs", "vb", "vl", "antw", "tr", "rv", "res", "enc", "r", "i", "rif", "odp", "pd", "ynt", "ilt", "bls", "回复", "答复", "转发", "回覆",
    "轉寄", "返信", "転送", "답장", "전달", "ответ", "отв", "пересл",
];
/// For comparing: small letters, one space between words, without `Re:`, `Fwd:`, `AW:`, `Re[2]:` and the like.
pub fn plain_subject(subject: &str) -> String {
    let s = super::line(subject, 1000).to_lowercase();
    let mut s = s.as_str();
    while let Some((before, after)) = s.split_once([':', '：']) {
        let word = before.trim_end();
        let word = word.strip_suffix([']', ')']).map_or(word, |w| w.trim_end_matches(|c: char| c.is_ascii_digit()).trim_end_matches(['[', '(']));
        if !PREFIXES.contains(&word.trim_end()) {
            break;
        }
        s = after.trim_start();
    }
    s.to_string()
}
