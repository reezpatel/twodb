//! What only an app needs, and no server knows: what to tell the user, the SIMs and the contacts of the phone, and files. The
//! methods begin with `engage.device`, and are not in the contract. They look at everything, whatever spaces are selected.
use crate::{Engage, PhoneFields, PhoneSms, SmsReport, methods::blocking, sms::sms_waits, store::Copy};
use engage_api::*;
use engage_core::rules::{DAY, invalid, not_found, now, sender_id, store::Rows, threads};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value as Json, json};
use std::{collections::{BTreeMap, BTreeSet}, fs::File, path::PathBuf, time::Duration};
use twodb_contract::prelude::*;

pub(crate) const PREFIX: &str = "engage.device.";
/// The note with the mails of the last day that the user was told about, or that were no news.
const TOLD: &str = "engage.told";
/// Older ones are no news, e.g. after a week without a network.
const NEW: i64 = DAY;

/// A file on this device for a method. `of` says what it is for, if there are several.
#[derive(Debug, Clone)]
pub struct FileToSend {
    pub of: String,
    pub path: PathBuf,
}

/// The conversations that are in notifications now.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct AskNews {
    #[serde(default)]
    pub mail: Vec<Id<ThreadRow>>,
    #[serde(default)]
    pub sms: Vec<Id<SmsThreadRow>>,
}
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct News {
    /// The oldest first. Each one until [`Engage::told`] was called with it.
    pub fresh: Vec<NewMail>,
    /// Of those that were asked for: read, moved or deleted meanwhile, also on another device.
    pub gone: Vec<String>,
}
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct NewMail {
    pub id: Id<MessageRow>,
    pub thread: Id<ThreadRow>,
    pub account: Id<AccountRow>,
    /// If it is probably somebody else, only the address, so that the name does not deceive.
    pub from: String,
    pub address: String,
    pub subject: String,
    pub snippet: String,
    pub at: i64,
}
/// A message of the phone as it is in Engage now.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TakenSms {
    pub sms: SmsRow,
    pub place: String,
    pub muted: bool,
    pub unread: bool,
}

fn json(v: impl Serialize) -> Result<Json> {
    serde_json::to_value(v).map_err(Error::internal)
}
fn read<T: DeserializeOwned>(v: Json) -> Result<T> {
    serde_json::from_value(v).map_err(|e| Error::new("invalid_params", e.to_string()))
}
fn open(f: &FileToSend) -> Result<File> {
    File::open(&f.path).map_err(|e| Error { detail: Some(e.to_string()), ..Error::new("file.unreadable", "This file cannot be read.") })
}
fn recent(r: &twodb_client::Rows) -> Result<Vec<MessageRow>> {
    r.all(MessageRow::query().filter(MessageRow::OWNER_ID.eq(r.user())).filter(MessageRow::AT.gt(now() - NEW)).order(MessageRow::AT.asc()))
}

impl Engage {
    /// Which mails the user has to be told about, as set for each account, and which notifications can go. Nothing of what came
    /// with the first download is new.
    pub fn news(&self, shown: &AskNews) -> Result<News> {
        // Until it is complete, everything is still coming.
        if self.workspace().state().last_sync.is_none() {
            return Ok(News::default());
        }
        let note = self.workspace().read(|r| r.note(TOLD))?;
        let Some(told) = note.and_then(|n| serde_json::from_str::<BTreeSet<Id<MessageRow>>>(&n).ok()) else {
            self.told(None)?;
            return Ok(News::default());
        };
        let (news, seen) = self.workspace().read(|rows| {
            let r = rows.in_spaces(&[]);
            let accounts: BTreeMap<_, _> = r.all(AccountRow::query())?.into_iter().map(|a| (a.id, a)).collect();
            let (mut news, mut seen) = (News::default(), vec![]);
            for m in recent(&r)?.into_iter().filter(|m| !told.contains(&m.id)) {
                // The rest of it comes in a moment.
                let (Some(a), Some(t)) = (accounts.get(&m.account_id), r.get::<ThreadRow>(&m.thread_id)?) else { continue };
                if !tells(&r, a, &t, &m)? {
                    seen.push(m.id);
                    continue;
                }
                let (p, plain) = (&m.sender.0, m.sender.0.address.clone());
                let from = if m.verified == "fail" || p.name.trim().is_empty() { plain.clone() } else { p.name.trim().to_string() };
                news.fresh.push(NewMail { id: m.id, thread: m.thread_id, account: m.account_id, from, address: plain, subject: m.subject.clone(), snippet: m.snippet.clone(), at: m.at });
            }
            for id in &shown.mail {
                if r.get::<ThreadRow>(id)?.is_none_or(|t| t.place != "inbox" || t.last_in_at <= t.seen_at) {
                    news.gone.push(id.to_string());
                }
            }
            for id in &shown.sms {
                if r.get::<SmsThreadRow>(id)?.is_none_or(|t| t.place != "inbox" || t.last_in_at <= t.seen_at) {
                    news.gone.push(id.to_string());
                }
            }
            Ok::<_, Error>((news, seen))
        })?;
        // Read already, or not wanted: that is no news later either, whatever changes.
        if !seen.is_empty() {
            self.told(Some(&seen))?;
        }
        Ok(news)
    }
    /// The user was told about these. None: about everything that is here.
    pub fn told(&self, mails: Option<&[Id<MessageRow>]>) -> Result<()> {
        self.workspace().edit(|tx| {
            let r = tx.in_spaces(&[]);
            let old: BTreeSet<Id<MessageRow>> = tx.note(TOLD)?.and_then(|n| serde_json::from_str(&n).ok()).unwrap_or_default();
            let new = |id: &Id<MessageRow>| mails.is_none_or(|m| old.contains(id) || m.contains(id));
            let all: BTreeSet<_> = recent(&r)?.into_iter().map(|m| m.id).filter(new).collect();
            tx.set_note(TOLD, Some(&serde_json::to_string(&all).map_err(Error::internal)?))
        })
    }

    /// Takes over messages, see [`take_sms`](Self::take_sms), and says where they are now.
    fn taken(&self, line: Id<SmsLineRow>, messages: &[PhoneSms]) -> Result<Vec<Option<TakenSms>>> {
        let ids = self.take_sms(line, messages)?;
        self.workspace().read(|r| {
            let one = |id: Id<SmsRow>| {
                let Some(sms) = r.get::<SmsRow>(&id)? else { return Ok(None) };
                let t = r.get::<SmsThreadRow>(&sms.thread_id)?;
                let unread = t.as_ref().is_some_and(|t| t.last_in_at > t.seen_at);
                Ok(Some(TakenSms { place: t.as_ref().map_or("inbox".into(), |t| t.place.clone()), muted: t.is_some_and(|t| t.muted), unread, sms }))
            };
            ids.into_iter().map(one).collect()
        })
    }

    /// The row with its file. If nobody opened it before, the server takes it out of the mail first.
    pub async fn attachment(&self, message: Id<MessageRow>, id: Id<AttachmentRow>) -> Result<AttachmentRow> {
        let there = || self.row::<AttachmentRow>((message, id));
        let a = there().await?;
        if a.file.is_some() {
            return Ok(a);
        }
        self.workspace().call_in(OpenAttachment { message, id, image: None }, &[]).await?;
        self.workspace().sync_now().await?;
        there().await?.file.map(|f| AttachmentRow { file: Some(f), ..a }).ok_or_else(not_found)
    }
    /// The same for the complete mail.
    pub async fn original(&self, id: Id<MessageRow>) -> Result<MessageRow> {
        let m = self.row::<MessageRow>(id).await?;
        if m.original.is_some() {
            return Ok(m);
        }
        self.workspace().call_in(OpenOriginal { id }, &[]).await?;
        self.workspace().sync_now().await?;
        let m = self.row::<MessageRow>(id).await?;
        if m.original.is_some() { Ok(m) } else { Err(not_found()) }
    }
    async fn row<R: engage_core::rules::store::Table>(&self, key: R::Key) -> Result<R>
    where
        R::Key: std::marker::Send + 'static,
    {
        let w = self.workspace().clone();
        blocking(move || w.read(|r| Copy(r).get::<R>(&key)?.ok_or_else(not_found))).await
    }

    /// For work in the background with a time limit. False if there is more to do.
    pub async fn sync_for(&self, limit: Duration) -> Result<bool> {
        self.workspace().sync_for(limit).await
    }

    /// The methods for screens and services, without the [`PREFIX`].
    pub(crate) async fn call_device(&self, what: &str, params: Json) -> Result<Json> {
        #[derive(Deserialize)]
        struct Next { after: i64, count: usize, zone: String }
        #[derive(Deserialize)]
        struct Told { mails: Vec<Id<MessageRow>> }
        #[derive(Deserialize)]
        struct Line { line: SmsLineRow, space: SpaceId }
        #[derive(Deserialize)]
        struct Take { line: Id<SmsLineRow>, messages: Vec<PhoneSms> }
        #[derive(Deserialize)]
        struct Lines { lines: Vec<Id<SmsLineRow>> }
        #[derive(Deserialize)]
        struct Report { id: Id<SmsRow>, /** sent, delivered, failed */ state: String, #[serde(default)] problem: Option<String> }
        #[derive(Deserialize)]
        struct Known { known: BTreeMap<Id<ContactRow>, String> }
        #[derive(Deserialize)]
        struct Changed { id: Id<ContactRow>, #[serde(default)] mark: Option<String>, fields: PhoneFields, changed_at: i64 }
        #[derive(Deserialize)]
        struct Of<T> { id: T }
        #[derive(Deserialize)]
        struct Part { message: Id<MessageRow>, id: Id<AttachmentRow> }
        macro_rules! here {
            ($type:ty, |$r:tt, $me:ident| $do:expr) => {{
                let ($r, $me) = (read::<$type>(params)?, self.clone());
                blocking(move || json($do)).await
            }};
        }
        match what {
            "reminders" => here!(Next, |r, me| me.reminders(r.after, r.count.min(500), &r.zone)?),
            "news" => here!(AskNews, |r, me| me.news(&r)?),
            "told" => here!(Told, |r, me| me.told(Some(&r.mails))?),
            "unread" => {
                let w = self.workspace().clone();
                blocking(move || w.read(|r| {
                    let r = r.in_spaces(&[]);
                    json(threads::unread(&Copy(&r), &r.all(AccountRow::query())?)?.iter().map(|u| u.count).sum::<u32>())
                })).await
            }
            "sms.start" => here!(serde::de::IgnoredAny, |_, me| me.sms_after_start()?),
            "sms.line" => here!(Line, |r, me| me.save_sms_line(r.line, r.space)?),
            "sms.take" => here!(Take, |r, me| me.taken(r.line, &r.messages)?),
            "sms.send" => here!(SendSms, |r, me| me.send_sms_here(r)?),
            "sms.waiting" => {
                let (r, w) = (read::<Lines>(params)?, self.workspace().clone());
                let lines = r.lines.clone();
                if !blocking(move || w.read(|r| sms_waits(r, &lines))).await? {
                    return Ok(json!([]));
                }
                json(self.take_sms_to_send(&r.lines).await?)
            }
            // The lists have it only page by page, and a notification opens a conversation without a list.
            "sms.thread" => here!(Of<Id<SmsThreadRow>>, |r, me| me.workspace().read(|rows| rows.get::<SmsThreadRow>(&r.id)?.ok_or_else(not_found))?),
            "sms.report" => here!(Report, |r, me| me.report_sms(r.id, match &*r.state {
                "sent" => SmsReport::Sent,
                "delivered" => SmsReport::Delivered,
                "failed" => SmsReport::Failed(r.problem.unwrap_or_else(|| "The phone could not send it.".into())),
                _ => return Err(invalid("It can be sent, delivered or failed.")),
            })?),
            "contacts.changes" => here!(Known, |r, me| me.contact_changes(&r.known)?),
            "contacts.take" => here!(Changed, |r, me| me.take_contact(r.id, r.mark.as_deref(), r.fields, r.changed_at)?),
            "contacts.deleted" => here!(Of<Id<ContactRow>>, |r, me| me.contact_deleted_in_phone(r.id)?),
            "attachment" => { let r = read::<Part>(params)?; json(self.attachment(r.message, r.id).await?) }
            "original" => json(self.original(read::<Of<Id<MessageRow>>>(params)?.id).await?),
            _ => Err(Error::new("method.not_found", "There is no such method.")),
        }
    }

    /// The methods that take a file of this device: `engage.device.draft.attach`, `engage.device.photo` and
    /// `engage.device.sms.file`. The file is copied, and can be deleted afterwards.
    pub async fn call_json_with_files(&self, method: &str, params: Json, files: Vec<FileToSend>) -> Result<Json> {
        #[derive(Deserialize)]
        struct ToDraft { draft: Id<DraftRow>, name: String, kind: String }
        #[derive(Deserialize)]
        struct ToContact { contact: Id<ContactRow>, kind: String }
        #[derive(Deserialize)]
        struct ToSms { sms: Id<SmsRow>, position: u32, kind: String }
        let [file] = <[_; 1]>::try_from(files).map_err(|_| invalid("There has to be one file."))?;
        let me = self.clone();
        match method {
            "engage.device.draft.attach" => { let r = read::<ToDraft>(params)?; blocking(move || json(me.add_draft_file(r.draft, &r.name, &r.kind, open(&file)?)?)).await }
            "engage.device.photo" => { let r = read::<ToContact>(params)?; blocking(move || json(me.set_photo(r.contact, &r.kind, open(&file)?)?)).await }
            "engage.device.sms.file" => { let r = read::<ToSms>(params)?; blocking(move || json(me.add_sms_file(r.sms, r.position, &r.kind, open(&file)?)?)).await }
            _ => Err(invalid("This method takes no files.")),
        }
    }
}
fn tells(r: &twodb_client::Rows, a: &AccountRow, t: &ThreadRow, m: &MessageRow) -> Result<bool> {
    // What was there before the account was added is not new. Mail servers only know the time to the second.
    if m.direction != "in" || m.trashed || m.at < a.created_at / 1000 * 1000 || a.notify == "none" {
        return Ok(false);
    }
    if t.place != "inbox" || t.muted || m.at <= t.seen_at || t.snoozed_until.is_some_and(|at| at > now()) {
        return Ok(false);
    }
    // Important: somebody the user has written to.
    Ok(a.notify != "important" || r.get::<SenderRow>(&sender_id(r.user(), &m.sender.0.address))?.is_some_and(|s| s.written > 0))
}

