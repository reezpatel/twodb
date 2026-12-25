//! Takes over mails: finds the conversation, applies the rules, saves the original.
use crate::{Cx, Engage, MINUTE, from_core, invites, now, own_addresses, plain, tables::{BinRow, FetchedRow, HeadRow, MentionRow}, thinking, to_core};
use engage_api::*;
use engage_core::{calendar::{Invitation, Method}, mail::{self, Head, Near, Parsed, Threads}, provider::{Place, Raw}};
use futures_util::StreamExt;
use std::{collections::{BTreeMap, BTreeSet}, sync::Arc};
use twodb_sdk::prelude::*;

/// Files that are sent to the storage at the same time.
const AT_ONCE: usize = 6;
/// Shown in lists.
const PEOPLE: usize = 10;

#[derive(Clone)]
pub enum How {
    /// Rules and events only here.
    New,
    Old,
    /// New if it came after this time.
    Compared { since: i64 },
    /// We sent it ourselves.
    /// `header_id` is what the provider made of ours.
    Sent { draft: Box<DraftRow>, header_id: Option<String> },
}
pub struct Mail {
    pub raw: Raw,
    pub parsed: Parsed,
    /// The `Message-ID` we gave it, if we sent it and the provider changed that.
    mark: Option<String>,
}
impl Mail {
    fn read(raw: Raw, server: &str) -> Mail {
        let mark = (raw.place == Place::Sent).then(|| mark(&raw.bytes)).flatten();
        Mail { parsed: mail::parse(&raw.bytes, server), mark, raw }
    }
}
/// Gmail has it in a header of its own. Only believed in sent mail, as everybody else can write it too.
fn mark(bytes: &[u8]) -> Option<String> {
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(100_000)]);
    let line = head.lines().take_while(|l| !l.is_empty()).find(|l| l.get(..12).is_some_and(|n| n.eq_ignore_ascii_case("x-engage-id:")))?;
    Some(line[12..].trim().trim_matches(['<', '>']).to_string()).filter(|m| !m.is_empty())
}

/// The name with which the server of the provider signs what it checked. Empty if it is not known: then nothing is believed.
fn signs_as(provider: &str, address: &str) -> &'static str {
    let domain = address.rsplit('@').next().unwrap_or_default().to_lowercase();
    match (provider, &*domain) {
        ("gmail", _) => "mx.google.com",
        (_, d) if d.starts_with("yahoo.") || d == "ymail.com" => "yahoo.com",
        (_, "icloud.com" | "me.com" | "mac.com") => "icloud.com",
        (_, "fastmail.com" | "fastmail.fm") => "messagingengine.com",
        _ => "",
    }
}
/// The same mail and place always give the same id, so nothing more needs to be remembered to find the file again.
pub fn attachment_id(message: Id<MessageRow>, position: u32) -> Id<AttachmentRow> {
    Id::derived("engage.attachment", &format!("{message}/{position}"))
}
pub fn sender_id(user: UserId, address: &str) -> Id<SenderRow> {
    Id::derived("engage.sender", &format!("{user}/{}", plain(address)))
}

/// Saves these mails, and then runs `finish` in a transaction, usually to move the cursor. If it is interrupted, it can be
/// done again with the same mails. Does nothing if the account is gone.
pub async fn store(cx: &Cx, account: Id<AccountRow>, mails: Vec<Raw>, how: How, finish: impl FnOnce(&Tx<Engage>) -> Result<()> + std::marker::Send + 'static) -> Result<()> {
    let db = || cx.db().unfiltered("mail is taken over");
    let Some(a) = db().get::<AccountRow>(account).await? else { return Ok(()) };
    let server = signs_as(&a.provider, &a.address);
    let mails = thinking(move || mails.into_iter().map(|raw| Mail::read(raw, server)).collect::<Vec<_>>()).await?;
    let mails = Arc::new(mails);
    let all = mails.clone();
    let to_store = db()
        .tx(move |tx| {
            let Some(a) = tx.get(&account)?.filter(|a: &AccountRow| a.state != "removing") else { return Ok(None) };
            let mut taking = Taking::new(tx, a)?;
            let mut files = vec![];
            for (i, m) in all.iter().enumerate() {
                files.extend(taking.take(m, &how)?.map(|(message, file)| (i, message, file)));
            }
            taking.end()?;
            Ok::<_, Error>(Some(files))
        })
        .await?;
    let Some(to_store) = to_store else { return Ok(()) };
    let files = cx.files().unfiltered("originals of mails");
    let work = to_store.iter().map(|(i, message, file)| {
        let (files, raw) = (&files, &mails[*i].raw);
        async move {
            match files.save(message, *file, "message/rfc822", raw.bytes.to_vec()).await {
                // From the last try.
                Err(e) if e.code == "file.already_uploaded" => Ok((raw.remote_id.clone(), message.id, true)),
                // The mail itself is more important. Its files come from the provider then.
                Err(e) if e.code == "storage_full" || e.code == "file.too_large" => {
                    warn!(message = %message.id, "the original was not saved: {}", e.code);
                    Ok((raw.remote_id.clone(), message.id, false))
                }
                // The mail was deleted meanwhile, e.g. with its account.
                Err(e) if e.code == "not_found" => Ok((raw.remote_id.clone(), message.id, true)),
                r => r.map(|_| (raw.remote_id.clone(), message.id, true)),
            }
        }
    });
    let saved: Vec<Result<(String, Id<MessageRow>, bool)>> = futures_util::stream::iter(work.collect::<Vec<_>>()).buffer_unordered(AT_ONCE).collect().await;
    let saved = saved.into_iter().collect::<Result<Vec<_>>>()?;
    db().tx(move |tx| {
        if tx.get(&account)?.is_none_or(|a: AccountRow| a.state == "removing") {
            return Ok(());
        }
        for (remote_id, message, is_there) in saved {
            tx.edit(&(account, remote_id), |f: &mut FetchedRow| f.stored = true)?;
            if !is_there && tx.get::<MessageRow>(&message)?.is_some() {
                tx.edit(&message, |m: &mut MessageRow| m.original = None)?;
            }
        }
        finish(tx)
    })
    .await
}

/// One transaction that takes over some mails.
struct Taking<'t, 'a> {
    tx: &'t Tx<'a, Engage>,
    account: AccountRow,
    own: Vec<String>,
    rules: Vec<RuleRow>,
    /// Conversations with other mails than before.
    changed: BTreeSet<Id<ThreadRow>>,
}

impl<'t, 'a> Taking<'t, 'a> {
    fn new(tx: &'t Tx<'a, Engage>, account: AccountRow) -> Result<Self> {
        let rules = tx.all(RuleRow::query().filter(RuleRow::OWNER_ID.eq(account.owner_id)).filter(RuleRow::ACTIVE.eq(true)).order(RuleRow::POSITION.asc()))?;
        let rules = rules.into_iter().filter(|r| r.account_id.is_none_or(|a| a == account.id)).collect();
        Ok(Taking { own: own_addresses(tx, &account)?, tx, account, rules, changed: BTreeSet::new() })
    }
    fn end(self) -> Result<()> {
        self.changed.iter().try_for_each(|t| count(self.tx, *t, false))
    }

    /// The row and the file if the original has to be saved.
    fn take(&mut self, m: &Mail, how: &How) -> Result<Option<(MessageRow, FileId)>> {
        let (tx, account_id, user) = (self.tx, self.account.id, self.account.owner_id);
        let (raw, p) = (&m.raw, &m.parsed);
        let is_new = match how {
            How::New => true,
            How::Compared { since } => raw.at > *since,
            How::Old | How::Sent { .. } => false,
        };
        if let Some(f) = tx.get::<FetchedRow>(&(account_id, raw.remote_id.clone()))? {
            let message = f.message_id.filter(|_| !f.stored).map(|id| tx.get(&id)).transpose()?.flatten();
            return Ok(message.and_then(|m: MessageRow| Some((m.clone(), m.original?))));
        }
        let known_as = m.mark.clone().unwrap_or(p.header_id.clone());
        let mut fetched = FetchedRow { account_id, remote_id: raw.remote_id.clone(), header_id: known_as.clone(), message_id: None, stored: true };
        let same = FetchedRow::query().filter(FetchedRow::ACCOUNT_ID.eq(account_id)).filter(FetchedRow::HEADER_ID.eq(known_as));
        if let Some(known) = tx.first(same)? {
            // In another folder, or it is one that we sent.
            fetched.message_id = known.message_id;
            tx.insert(&fetched)?;
            if let Some(m) = known.message_id.map(|id| tx.get(&id)).transpose()?.flatten() {
                self.once_more(m, p, raw.place, is_new)?;
            }
            return Ok(None);
        }
        // Answers refer to the one the provider gave it.
        let header_id = match how {
            How::Sent { header_id: Some(h), .. } => h.clone(),
            _ => p.header_id.clone(),
        };

        let out = match how {
            How::Sent { .. } => true,
            // In the inbox, also from oneself, it wants to be read.
            _ => raw.place == Place::Sent || (raw.place != Place::Inbox && raw.place != Place::Spam && self.own.contains(&plain(&p.sender.address))),
        };
        let mut effect = Effect::default();
        if is_new && !out {
            let blocked = tx.get(&sender_id(user, &p.sender.address))?.is_some_and(|s: SenderRow| s.blocked);
            effect = self.rules_for(p);
            if blocked {
                effect.place = Some("spam");
            }
        }
        let own_place = match raw.place {
            Place::Inbox => "inbox",
            Place::Spam => "spam",
            Place::Trash => "trash",
            Place::Sent | Place::Archive => "archive",
        };
        // A rule does not take a mail out of spam or trash.
        let place = effect.place.filter(|_| own_place == "inbox" || own_place == "archive").unwrap_or(own_place);
        let at = if raw.at > 0 { raw.at } else { p.at.unwrap_or(now()).min(now()) };
        let read = raw.read || out || effect.read;
        let thread = self.thread_for(p, how, place, at)?;
        // Mail servers tell only the second, and their clocks differ from ours. An answer comes after what it answers.
        let last = thread.map(|t| tx.get(&t)).transpose()?.flatten().map_or(0, |t: ThreadRow| t.last_at);
        let at = if is_new && !out && (at..at + MINUTE).contains(&last) { last + 1 } else { at };
        let id: Id<MessageRow> = Id::new();
        let thread = match thread {
            Some(t) => {
                self.arrived(t, place, at, out, read, is_new)?;
                t
            }
            None => {
                let t = ThreadRow {
                    id: Id::new(), owner_id: user, account_id, subject: p.subject.clone(), snippet: String::new(), people: Json(vec![]), messages: 0, has_files: false, has_sent: false,
                    last_at: at, last_in_at: if out { 0 } else { at }, place: place.into(), placed_for: if effect.place == Some(place) { at } else { 0 }, seen_at: if read { at } else { 0 }, starred: false, muted: false, snoozed_until: None,
                };
                tx.insert(&t)?;
                bin(tx, "thread", t.id, is_bin(place))?;
                t.id
            }
        };
        self.remember(p, &header_id, thread, place)?;
        effect.apply(tx, thread)?;
        let bcc = if let How::Sent { draft, .. } = how { draft.bcc.0.clone() } else { people(&p.bcc) };
        // Anybody can write anything into a mail, so one that says a wrong sender changes nothing.
        let event_id = match &p.invitation {
            Some(i) if !out && !is_bin(place) && p.verified.as_str() != "fail" && (is_new || matters(i)) => invites::received(tx, &self.account, id, &p.sender.address, at, i)?,
            _ => None,
        };
        let invite = p.invitation.as_ref().filter(|i| matches!(i.method, Method::Request | Method::Cancel)).and_then(|i| {
            let e = i.events.first()?;
            Some(Invite { uid: e.uid.clone(), cancelled: matches!(i.method, Method::Cancel), title: e.title.clone(), starts_at: e.starts_at, event_id })
        });
        let file = FileId::new();
        let message = MessageRow {
            id, owner_id: user, account_id, thread_id: thread, direction: if out { "out" } else { "in" }.into(), header_id, sender: Json(from_core(p.sender.clone())),
            recipients: Json(people(&p.recipients)), cc: Json(people(&p.cc)), bcc: Json(bcc), reply_to: Json(people(&p.reply_to)), subject: p.subject.clone(), snippet: p.snippet.clone(), at,
            size: raw.bytes.len() as i64, verified: p.verified.as_str().into(), unsubscribe: p.unsubscribe.as_ref().map(ToString::to_string), invite: Json(invite), original: Some(file),
            trashed: place == "trash",
        };
        tx.insert(&message)?;
        tx.insert(&MessageBodyRow { id, owner_id: user, text: p.text.clone(), html: p.html.clone(), cut: p.cut })?;
        for a in &p.attachments {
            tx.insert(&AttachmentRow {
                message_id: id, id: attachment_id(id, a.position), name: a.name.clone(), kind: a.kind.clone(), size: a.size as i64, content_id: a.content_id.clone(), file: None,
            })?;
        }
        if p.attachments.iter().any(|a| !a.inline) {
            tx.edit(&thread, |t: &mut ThreadRow| t.has_files = true)?;
        }
        tx.insert(&HeadRow { id, account_id, subject: mail::plain_subject(&p.subject), at, refers_to: Json(p.references.clone()) })?;
        fetched.message_id = Some(id);
        fetched.stored = false;
        tx.insert(&fetched)?;
        if place == "trash" {
            bin(tx, "message", id, true)?;
        }
        if place != "spam" && place != "trash" {
            self.know(&message)?;
        }
        self.changed.insert(thread);
        if is_new && !out && !is_bin(place) {
            tx.emit_about(MailReceived { message: id, thread, account: account_id }, &message)?;
        }
        Ok(Some((message, file)))
    }

    /// Finds the conversation, and joins those that belong together.
    fn thread_for(&mut self, p: &Parsed, how: &How, place: &str, at: i64) -> Result<Option<Id<ThreadRow>>> {
        if let How::Sent { draft, .. } = how
            && draft.kind == "reply"
            && let Some(about) = draft.about
            && let Some(m) = self.tx.get(&about)?.filter(|m: &MessageRow| m.account_id == self.account.id)
        {
            return Ok(Some(m.thread_id));
        }
        let head = Head {
            header_id: &p.header_id, in_reply_to: &p.in_reply_to, references: &p.references, subject: &p.subject,
            people: std::iter::once(&p.sender).chain(&p.recipients).chain(&p.cc).collect(), at,
        };
        let mut look = Look { tx: self.tx, account: self.account.id, owner: self.account.owner_id, spam: place == "spam" };
        let found = mail::place(&head, &mut look)?;
        let Some(into) = found.thread else { return Ok(None) };
        for from in found.joins {
            self.join(into, from)?;
            self.changed.remove(&from);
        }
        self.changed.insert(into);
        Ok(Some(into))
    }
    /// A mail in spam speaks only for itself. Otherwise it could draw others into spam by naming them.
    fn remember(&self, p: &Parsed, own: &str, thread_id: Id<ThreadRow>, place: &str) -> Result<()> {
        let others = p.in_reply_to.iter().chain(&p.references).filter(|_| place != "spam");
        for id in std::iter::once(own).chain(others.map(String::as_str)) {
            let key = (self.account.id, id.to_string());
            match self.tx.get::<MentionRow>(&key)? {
                Some(m) if m.thread_id == thread_id => {}
                Some(_) if place == "spam" => {}
                Some(_) => drop(self.tx.edit(&key, |m: &mut MentionRow| m.thread_id = thread_id)?),
                None => self.tx.insert(&MentionRow { account_id: self.account.id, header_id: id.to_string(), thread_id })?,
            }
        }
        Ok(())
    }

    /// What another mail changes in a conversation that is there already.
    fn arrived(&self, id: Id<ThreadRow>, place: &str, at: i64, out: bool, read: bool, is_new: bool) -> Result<()> {
        let t: ThreadRow = self.tx.get(&id)?.ok_or_else(crate::not_found)?;
        let by_user = t.placed_for > 0;
        let to = match (place, &*t.place) {
            // Mail that waits for the user brings the conversation back, unless it is muted or was called spam.
            ("inbox", "archive" | "trash") if !out && is_new && !t.muted => "inbox",
            // Old mail comes in any order. What the user has decided meanwhile stays.
            ("inbox", "archive" | "trash") if !is_new && !by_user => "inbox",
            ("archive", "trash") if !by_user => "archive",
            (_, now) => now,
        }
        .to_string();
        let wakes = is_new && !out && place == "inbox" && !t.muted;
        if is_bin(&t.place) != is_bin(&to) {
            bin(self.tx, "thread", id, is_bin(&to))?;
        }
        self.tx.edit(&id, |t: &mut ThreadRow| {
            t.place = to;
            // `count` does this at the end. Until then, others of the same page may need it.
            t.last_at = t.last_at.max(at);
            if !out {
                t.last_in_at = t.last_in_at.max(at);
            }
            if read {
                t.seen_at = t.seen_at.max(at);
            }
            if is_new && !out && !read {
                // Nobody can have seen it yet, whatever time it has.
                t.seen_at = t.seen_at.min(at - 1);
            }
            if wakes {
                t.snoozed_until = None;
            }
        })?;
        Ok(())
    }
    /// Another copy of a mail that is here.
    fn once_more(&mut self, m: MessageRow, p: &Parsed, place: Place, is_new: bool) -> Result<()> {
        let mine = self.own.contains(&plain(&m.sender.0.address));
        let to_me = m.recipients.0.iter().chain(&m.cc.0).chain(&m.bcc.0).any(|r| self.own.contains(&plain(&r.address)));
        match place {
            // Sent to oneself: now it is there to be read.
            Place::Inbox if is_new && mine && to_me && m.direction == "out" => {
                self.arrived(m.thread_id, "inbox", m.at, false, false, true)?;
                self.tx.edit(&m.thread_id, |t: &mut ThreadRow| t.seen_at = t.seen_at.min(m.at - 1))?;
            }
            Place::Sent => {
                if mine && m.direction == "in" {
                    self.tx.edit(&m.id, |m: &mut MessageRow| m.direction = "out".into())?;
                }
                if m.header_id != p.header_id {
                    self.tx.edit(&m.id, |m: &mut MessageRow| m.header_id = p.header_id.clone())?;
                    self.remember(p, &p.header_id, m.thread_id, "archive")?;
                }
            }
            _ => return Ok(()),
        }
        self.changed.insert(m.thread_id);
        Ok(())
    }

    fn join(&self, into: Id<ThreadRow>, from: Id<ThreadRow>) -> Result<()> {
        let tx = self.tx;
        let (Some(a), Some(b)) = (tx.get::<ThreadRow>(&into)?, tx.get::<ThreadRow>(&from)?) else { return Ok(()) };
        for m in tx.all(MessageRow::query().filter(MessageRow::OWNER_ID.eq(b.owner_id)).filter(MessageRow::THREAD_ID.eq(from)))? {
            tx.edit(&m.id, |m: &mut MessageRow| m.thread_id = into)?;
        }
        for m in tx.all(MentionRow::query().filter(MentionRow::THREAD_ID.eq(from)))? {
            tx.edit(&(m.account_id, m.header_id), |m: &mut MentionRow| m.thread_id = into)?;
        }
        for l in tx.all(ThreadLabelRow::query().filter(ThreadLabelRow::THREAD_ID.eq(from)))? {
            add_label(tx, into, l.label_id)?;
        }
        bin(tx, "thread", from, false)?;
        tx.delete::<ThreadRow>(&from)?;
        let unread: Vec<i64> = [&a, &b].iter().filter(|t| t.last_in_at > t.seen_at).map(|t| t.seen_at).collect();
        let best = |x: &ThreadRow| ["inbox", "archive", "trash", "spam"].iter().position(|p| *p == x.place).unwrap_or(9);
        let place = if best(&a) <= best(&b) { a.place.clone() } else { b.place.clone() };
        if is_bin(&a.place) != is_bin(&place) {
            bin(tx, "thread", into, is_bin(&place))?;
        }
        tx.edit(&into, |t: &mut ThreadRow| {
            t.place = place;
            t.placed_for = a.placed_for.max(b.placed_for);
            t.seen_at = unread.into_iter().min().unwrap_or(a.seen_at.max(b.seen_at));
            (t.last_at, t.last_in_at) = (a.last_at.max(b.last_at), a.last_in_at.max(b.last_in_at));
            t.starred |= b.starred;
            t.muted &= b.muted;
            t.has_files |= b.has_files;
            t.has_sent |= b.has_sent;
            t.snoozed_until = a.snoozed_until.zip(b.snoozed_until).map(|(a, b)| a.min(b));
        })?;
        Ok(())
    }

    fn rules_for(&self, p: &Parsed) -> Effect {
        let mail = mail::RuleMail {
            sender: Some(&p.sender), recipients: p.recipients.iter().chain(&p.cc).collect(), subject: &p.subject, text: &p.text,
            files: p.attachments.iter().filter(|a| !a.inline).map(|a| &*a.name).collect(),
        };
        let mut effect = Effect::default();
        for r in self.rules.iter().filter(|r| mail::matches(&conditions(r), &mail)) {
            effect.add(&r.actions.0);
        }
        effect
    }

    /// For suggestions while typing an address.
    fn know(&self, m: &MessageRow) -> Result<()> {
        let out = m.direction == "out";
        let all: Vec<&Person> = if out { m.recipients.0.iter().chain(&m.cc.0).chain(&m.bcc.0).collect() } else { vec![&m.sender.0] };
        let mut done = BTreeSet::new();
        for p in all.into_iter().filter(|p| crate::is_address(&p.address)) {
            let address = plain(&p.address);
            if !done.insert(address.clone()) || self.own.contains(&address) {
                continue;
            }
            let id = sender_id(m.owner_id, &address);
            match self.tx.get::<SenderRow>(&id)? {
                Some(s) if !out && s.last_at >= m.at && !s.name.is_empty() => {}
                Some(_) => drop(self.tx.edit(&id, |s: &mut SenderRow| {
                    s.written += i64::from(out);
                    // Of what others write into the name, only the sender's own is believed.
                    if !p.name.is_empty() && (s.name.is_empty() || (!out && m.at > s.last_at)) {
                        s.name = p.name.clone();
                    }
                    s.last_at = s.last_at.max(m.at);
                })?),
                None => self.tx.insert(&SenderRow { id, owner_id: m.owner_id, address, name: p.name.clone(), written: i64::from(out), last_at: m.at, show_images: false, blocked: false })?,
            }
        }
        Ok(())
    }
}
/// Of old mail, only invitations to what is not over. Answers in it are old news.
fn matters(i: &Invitation) -> bool {
    matches!(i.method, Method::Request | Method::Cancel) && i.events.iter().any(|e| e.over_at > now())
}
fn people(all: &[mail::Person]) -> Vec<Person> {
    all.iter().cloned().map(from_core).collect()
}
pub fn conditions(r: &RuleRow) -> Vec<mail::Condition> {
    let field = |f: &Field| match f {
        Field::From => mail::Field::From,
        Field::To => mail::Field::To,
        Field::Subject => mail::Field::Subject,
        Field::Text => mail::Field::Text,
        Field::HasFile => mail::Field::HasFile,
    };
    r.conditions.0.iter().map(|c| mail::Condition { field: field(&c.field), has: c.has.clone() }).collect()
}

/// What rules do with a mail.
#[derive(Default)]
pub struct Effect {
    pub place: Option<&'static str>,
    pub read: bool,
    star: bool,
    mute: bool,
    labels: Vec<Id<LabelRow>>,
}
impl Effect {
    pub fn add(&mut self, actions: &[Action]) {
        for a in actions {
            match a {
                Action::Label { label } => self.labels.push(*label),
                Action::Archive => self.place = self.place.or(Some("archive")),
                // Stronger than the archive, whichever rule comes first.
                Action::Trash => self.place = self.place.filter(|p| *p == "spam").or(Some("trash")),
                Action::Spam => self.place = Some("spam"),
                Action::Star => self.star = true,
                Action::MarkRead => self.read = true,
                Action::Mute => self.mute = true,
            }
        }
    }
    /// All but place and read.
    pub fn apply(&self, tx: &Tx<Engage>, thread: Id<ThreadRow>) -> Result<()> {
        if self.star || self.mute {
            tx.edit(&thread, |t: &mut ThreadRow| {
                t.starred |= self.star;
                t.muted |= self.mute;
            })?;
        }
        for l in &self.labels {
            // It may be deleted by now.
            if tx.get::<LabelRow>(l)?.is_some() {
                add_label(tx, thread, *l)?;
            }
        }
        Ok(())
    }
}
pub fn add_label(tx: &Tx<Engage>, thread_id: Id<ThreadRow>, label_id: Id<LabelRow>) -> Result<()> {
    if tx.get::<ThreadLabelRow>(&(thread_id, label_id))?.is_some() {
        return Ok(());
    }
    tx.insert(&ThreadLabelRow { thread_id, label_id })
}

struct Look<'t, 'a> {
    tx: &'t Tx<'a, Engage>,
    account: Id<AccountRow>,
    owner: UserId,
    /// For a mail in spam.
    spam: bool,
}
impl Look<'_, '_> {
    /// Spam does not get into good conversations, and good mail not into those that the provider called spam.
    fn fits(&self, id: Id<ThreadRow>) -> Result<bool> {
        Ok(self.tx.get(&id)?.is_some_and(|t: ThreadRow| match &*t.place {
            "spam" => self.spam || t.placed_for > 0,
            _ => !self.spam,
        }))
    }
}
impl Threads for Look<'_, '_> {
    type Id = Id<ThreadRow>;
    type Error = Error;
    fn with_ids(&mut self, ids: &[&str]) -> Result<Vec<(String, Self::Id)>> {
        let mut found = vec![];
        for id in ids {
            if let Some(m) = self.tx.get::<MentionRow>(&(self.account, id.to_string()))?
                && self.fits(m.thread_id)?
            {
                found.push((m.header_id, m.thread_id));
            }
        }
        Ok(found)
    }
    fn with_subject(&mut self, subject: &str, from: i64, until: i64) -> Result<Vec<Near<Self::Id>>> {
        // Newsletters have the same subject very often, so only the nearest on both sides are looked at.
        let middle = from + (until - from) / 2;
        let q = || HeadRow::query().filter(HeadRow::ACCOUNT_ID.eq(self.account)).filter(HeadRow::SUBJECT.eq(subject)).limit(20);
        let mut heads = self.tx.all(q().filter(HeadRow::AT.ge(from)).filter(HeadRow::AT.le(middle)).order(HeadRow::AT.desc()))?;
        heads.extend(self.tx.all(q().filter(HeadRow::AT.gt(middle)).filter(HeadRow::AT.le(until)).order(HeadRow::AT.asc()))?);
        let mut found = vec![];
        for h in heads {
            let Some(m) = self.tx.get(&h.id)?.filter(|m: &MessageRow| m.owner_id == self.owner) else { continue };
            if self.fits(m.thread_id)? {
                let people = std::iter::once(&m.sender.0).chain(&m.recipients.0).chain(&m.cc.0).map(to_core).collect();
                found.push(Near { thread: m.thread_id, at: h.at, people });
            }
        }
        Ok(found)
    }
}

pub fn is_bin(place: &str) -> bool {
    place == "trash" || place == "spam"
}
/// Notes since when something is in trash or spam, or that it is not any more.
pub fn bin(tx: &Tx<Engage>, what: &str, id: impl std::fmt::Display, is_in: bool) -> Result<()> {
    let key = (what.to_string(), id.to_string());
    match (tx.get::<BinRow>(&key)?, is_in) {
        (None, true) => tx.insert(&BinRow { what: key.0, id: key.1, since: now() }),
        (Some(_), false) => tx.delete::<BinRow>(&key),
        _ => Ok(()),
    }
}

/// Whether a mail has files, not counting pictures inside the text.
pub fn has_files(tx: &Tx<Engage>, id: Id<MessageRow>) -> Result<bool> {
    let files = tx.all(AttachmentRow::query().filter(AttachmentRow::MESSAGE_ID.eq(id)))?;
    if files.is_empty() || files.iter().any(|f| f.content_id.is_none()) {
        return Ok(!files.is_empty());
    }
    let html = tx.get::<MessageBodyRow>(&id)?.and_then(|b| b.html).unwrap_or_default().to_lowercase();
    Ok(files.iter().filter_map(|f| f.content_id.as_ref()).any(|c| !html.contains(&format!("cid:{}", c.to_lowercase()))))
}

/// Writes into the conversation what follows from its mails. Those in the trash count only if all are there.
pub fn count(tx: &Tx<Engage>, id: Id<ThreadRow>, look_for_files: bool) -> Result<()> {
    let Some(t) = tx.get::<ThreadRow>(&id)? else { return Ok(()) };
    let all = tx.all(MessageRow::query().filter(MessageRow::OWNER_ID.eq(t.owner_id)).filter(MessageRow::THREAD_ID.eq(id)).order(MessageRow::AT.asc()))?;
    let shown: Vec<&MessageRow> = if all.iter().any(|m| !m.trashed) { all.iter().filter(|m| !m.trashed).collect() } else { all.iter().collect() };
    let (Some(first), Some(last)) = (shown.first(), shown.last()) else {
        bin(tx, "thread", id, false)?;
        return tx.delete::<ThreadRow>(&id);
    };
    let own = match tx.get(&t.account_id)? {
        Some(a) => own_addresses(tx, &a)?,
        None => vec![],
    };
    let to_me = |m: &MessageRow| m.recipients.0.iter().chain(&m.cc.0).chain(&m.bcc.0).any(|r| own.contains(&plain(&r.address)));
    // Who wrote last comes first. The user is only there if there is nobody else.
    let mut people: Vec<(bool, Person)> = vec![];
    let mut known = BTreeMap::new();
    for m in shown.iter().rev() {
        let of = if m.direction == "out" { &m.recipients.0[..] } else { std::slice::from_ref(&m.sender.0) };
        for p in of {
            let me = own.contains(&plain(&p.address));
            let i = *known.entry(plain(&p.address)).or_insert(people.len());
            if i == people.len() {
                people.push((me, p.clone()));
            } else if people[i].1.name.is_empty() {
                people[i].1.name = p.name.clone();
            }
        }
    }
    if people.iter().any(|p| !p.0) {
        people.retain(|p| !p.0);
    }
    people.truncate(PEOPLE);
    let mut files = t.has_files;
    if look_for_files {
        files = false;
        for m in &shown {
            files |= has_files(tx, m.id)?;
        }
    }
    let new = ThreadRow {
        subject: first.subject.clone(),
        snippet: last.snippet.clone(),
        people: Json(people.into_iter().map(|p| p.1).collect()),
        messages: shown.len() as i64,
        has_files: files,
        has_sent: shown.iter().any(|m| m.direction == "out") || (t.has_sent && !look_for_files),
        last_at: last.at,
        last_in_at: shown.iter().filter(|m| m.direction == "in" || to_me(m)).map(|m| m.at).max().unwrap_or(0),
        ..t
    };
    tx.edit(&id, |t: &mut ThreadRow| *t = new).map(drop)
}
