use super::{Access, Body, Call, Kind, Wrong, forgotten, text};
use crate::provider::{Batch, Mail, Outgoing, PageSize, Place, ProviderError, Raw, Result, Sent};
use async_trait::async_trait;
use base64::{Engine, alphabet, engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig}};
use mail_parser::MessageParser;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeSet;
use tokio::time::Instant;
use twodb_http::reqwest::Method;

/// With or without `=` at the end.
const BASE64: GeneralPurpose = GeneralPurpose::new(&alphabet::URL_SAFE, GeneralPurposeConfig::new().with_decode_padding_mode(DecodePaddingMode::Indifferent));
/// Everything that is a mail, also in spam and trash.
const MAILS: &str = "-in:drafts -in:chats";
/// Google may replace the `Message-ID` of a mail. This one stays, so we recognise what we sent.
const MARK: &str = "X-Engage-ID";
/// So many sent mails are compared when looking for one.
const RECENT: usize = 100;

/// Mail of a Google account.
#[derive(Debug, Clone)]
pub struct Gmail {
    access: Access,
    page: PageSize,
}
/// Before `history`, everything is known. `page` and `rest` are left of a list that was too long for one batch.
#[derive(Serialize, Deserialize)]
struct Cursor {
    history: String,
    page: Option<String>,
    #[serde(default)]
    rest: Vec<String>,
    /// Where to go on after `rest`, if there is no other page.
    end: Option<String>,
}
#[derive(Serialize, Deserialize)]
struct OldPage {
    total: Option<u64>,
    page: Option<String>,
    rest: Vec<String>,
}

impl Gmail {
    pub fn new(access: Access) -> Gmail {
        Gmail { access, page: PageSize::default() }
    }
    pub fn pages(self, page: PageSize) -> Gmail {
        Gmail { page, ..self }
    }

    async fn ask(&self, units: u32, kind: Kind, call: Call<'_>) -> std::result::Result<Value, Wrong> {
        self.access.0.quota.take(units, kind).await;
        self.access.ask(call).await
    }
    fn url(&self, path: &str) -> String {
        format!("{}/gmail/v1/users/me/{path}", self.access.service().gmail)
    }

    /// `None`: it is gone, or not a mail.
    async fn read(&self, id: &str, kind: Kind) -> std::result::Result<Option<Raw>, Wrong> {
        let v = match self.ask(60, kind, Call::get(self.url(&format!("messages/{}", super::escaped(id)))).with("format", "raw")).await {
            Err(w) if w.is(404) => return Ok(None),
            v => v?,
        };
        let labels: Vec<&str> = v["labelIds"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        let has = |l| labels.contains(&l);
        if has("DRAFT") || has("CHAT") {
            return Ok(None);
        }
        let raw = v["raw"].as_str().and_then(|r| BASE64.decode(r).ok());
        let bytes = raw.ok_or_else(|| Wrong::Unclear { error: ProviderError::Connection { why: "Google sent a mail that cannot be read".into() }, answered: true })?.into();
        let place = [("TRASH", Place::Trash), ("SPAM", Place::Spam), ("INBOX", Place::Inbox), ("SENT", Place::Sent)].into_iter().find(|p| has(p.0));
        Ok(Some(Raw {
            remote_id: id.into(),
            bytes,
            place: place.map_or(Place::Archive, |p| p.1),
            at: v["internalDate"].as_str().and_then(|t| t.parse().ok()).unwrap_or(0),
            read: !has("UNREAD"),
        }))
    }
    /// Whether Google has refused this mail for so long that we go on without it. Only if it gives us others, or it is Google and not the mail.
    async fn gives_up(&self, id: &str, w: &Wrong) -> bool {
        if !matches!(w, Wrong::Status { .. } | Wrong::Unclear { answered: true, .. }) {
            return false;
        }
        let since = *self.access.0.broken.lock().unwrap().entry(id.into()).or_insert_with(Instant::now);
        if since.elapsed() < self.access.service().skip_after {
            return false;
        }
        let Ok((others, _)) = self.list(Kind::Now, MAILS, 5, None).await else { return false };
        let mut alone = true;
        for o in others.iter().filter(|o| *o != id) {
            alone = false;
            if self.read(o, Kind::Now).await.is_ok() {
                return true;
            }
        }
        alone
    }
    /// One after the other: the quota is slower anyway, and only one is held twice in memory. Gives what did not fit.
    async fn read_all(&self, ids: Vec<String>, kind: Kind) -> Result<(Vec<Raw>, Vec<String>)> {
        let (mut mails, mut bytes, mut ids) = (vec![], 0, ids.into_iter());
        while mails.len() < self.page.mails.max(1) && bytes < self.page.bytes.max(1) {
            let Some(id) = ids.next() else { break };
            match self.read(&id, kind).await {
                Ok(Some(m)) => {
                    self.access.0.broken.lock().unwrap().remove(&id);
                    bytes += m.bytes.len() as u64;
                    mails.push(m);
                }
                Ok(None) => {}
                // What we have cost a lot already. The next page begins with this one, and with its error.
                Err(_) if !mails.is_empty() => return Ok((mails, [id].into_iter().chain(ids).collect())),
                Err(w) if self.gives_up(&id, &w).await => tracing::warn!("a mail was skipped, as Google cannot read it: {}", ProviderError::from(w).code()),
                Err(w) => return Err(w.into()),
            }
        }
        Ok((mails, ids.collect()))
    }

    async fn list(&self, kind: Kind, query: &str, most: usize, page: Option<&str>) -> Result<(Vec<String>, Option<String>)> {
        let call = Call::get(self.url("messages")).with("q", query).with("includeSpamTrash", true).with("maxResults", most.clamp(1, 500)).maybe("pageToken", page);
        let v = self.ask(5, kind, call).await.map_err(|w| forgotten(w, page.is_some()))?;
        let ids = v["messages"].as_array().into_iter().flatten().map(|m| text(&m["id"])).collect();
        Ok((ids, v["nextPageToken"].as_str().map(String::from)))
    }
    async fn header(&self, id: &str, name: &str) -> Result<Option<String>> {
        let call = Call::get(self.url(&format!("messages/{}", super::escaped(id)))).with("format", "metadata").with("metadataHeaders", name);
        let v = match self.ask(20, Kind::Now, call).await {
            Err(w) if w.is(404) => return Ok(None),
            v => v?,
        };
        let mut all = v["payload"]["headers"].as_array().into_iter().flatten();
        Ok(all.find(|h| h["name"].as_str().is_some_and(|n| n.eq_ignore_ascii_case(name))).map(|h| text(&h["value"])))
    }
}

fn plain(id: &str) -> &str {
    id.trim().trim_matches(['<', '>'])
}
/// Google sends to those who are in the mail, so the hidden ones have to be there as well. It removes them for the others.
fn prepared(mail: &Outgoing) -> Result<Vec<u8>> {
    let refuse = |why: String| Err(ProviderError::Refused { why });
    if mail.recipients.is_empty() {
        return refuse("It has no recipients.".into());
    }
    if let Some(a) = mail.recipients.iter().find(|a| !crate::provider::imap::is_address(a)) {
        return refuse(format!("`{}` is not a mail address.", crate::provider::short(a)));
    }
    let parsed = MessageParser::new().parse_headers(&mail.bytes[..]);
    let seen: BTreeSet<String> = parsed.iter().flat_map(|m| [m.to(), m.cc(), m.bcc()]).flatten()
        .flat_map(|l| l.mailboxes().filter_map(|a| a.address().map(str::to_lowercase)).collect::<Vec<_>>()).collect();
    if let Some(a) = seen.iter().find(|s| !mail.recipients.iter().any(|r| r.to_lowercase() == **s)) {
        return refuse(format!("{a} is in the mail, but not one of its recipients."));
    }
    let hidden: Vec<&str> = mail.recipients.iter().map(|r| &**r).filter(|r| !seen.contains(&r.to_lowercase())).collect();
    let id = plain(&mail.header_id);
    if id.contains(|c: char| c.is_control()) {
        return refuse("Its id has a line break.".into());
    }
    let mut all = format!("{MARK}: {id}\r\n");
    if !hidden.is_empty() {
        all += &format!("Bcc: {}\r\n", hidden.join(",\r\n "));
    }
    Ok([all.as_bytes(), &mail.bytes].concat())
}

#[async_trait]
impl Mail for Gmail {
    async fn new(&self, cursor: Option<&str>) -> Result<Batch> {
        let token = |c: &Cursor| Some(serde_json::to_string(c).expect("plain values"));
        let Some(cursor) = cursor else {
            let v = self.ask(1, Kind::Now, Call::get(self.url("profile"))).await?;
            let history = v["historyId"].as_str().ok_or_else(|| ProviderError::Connection { why: "Google sent no cursor".into() })?;
            return Ok(Batch { cursor: token(&Cursor { history: history.into(), page: None, rest: vec![], end: None }), ..Batch::default() });
        };
        let mut c: Cursor = serde_json::from_str(cursor).map_err(|_| ProviderError::CursorGone)?;
        if c.rest.is_empty() {
            let call = Call::get(self.url("history")).with("startHistoryId", &c.history).with("historyTypes", "messageAdded").with("maxResults", 500).maybe("pageToken", c.page.as_deref());
            let v = self.ask(2, Kind::Now, call).await.map_err(|w| forgotten(w, true))?;
            let mut seen = BTreeSet::new();
            let added = v["history"].as_array().into_iter().flatten().flat_map(|h| h["messagesAdded"].as_array().into_iter().flatten());
            c.rest = added.map(|m| text(&m["message"]["id"])).filter(|id| !id.is_empty() && seen.insert(id.clone())).collect();
            c.page = v["nextPageToken"].as_str().map(String::from);
            // That of the first page: what arrives while we read the others may be in none of them.
            c.end = c.end.or_else(|| v["historyId"].as_str().map(String::from));
        }
        let (mails, rest) = self.read_all(std::mem::take(&mut c.rest), Kind::Now).await?;
        let more = !rest.is_empty() || c.page.is_some();
        c.rest = rest;
        if !more {
            c = Cursor { history: c.end.unwrap_or(c.history), page: None, rest: vec![], end: None };
        }
        let cursor = token(&c);
        Ok(Batch { mails, next: cursor.clone().filter(|_| more), cursor, total: None })
    }

    async fn old(&self, page: Option<&str>) -> Result<Batch> {
        let mut p: OldPage = match page {
            Some(p) => serde_json::from_str(p).map_err(|_| ProviderError::CursorGone)?,
            None => {
                let v = self.ask(1, Kind::Old, Call::get(self.url("profile"))).await?;
                OldPage { total: v["messagesTotal"].as_u64(), page: None, rest: vec![] }
            }
        };
        if p.rest.is_empty() {
            (p.rest, p.page) = self.list(Kind::Old, MAILS, self.page.mails, p.page.as_deref()).await?;
        }
        let (mails, rest) = self.read_all(p.rest, Kind::Old).await?;
        let more = !rest.is_empty() || p.page.is_some();
        let next = more.then(|| serde_json::to_string(&OldPage { rest, ..p }).expect("plain values"));
        Ok(Batch { mails, next, cursor: None, total: p.total })
    }

    async fn ids(&self, page: Option<&str>) -> Result<(Vec<String>, Option<String>)> {
        self.list(Kind::Now, MAILS, 500, page).await
    }
    async fn get(&self, remote_id: &str) -> Result<Option<Raw>> {
        Ok(self.read(remote_id, Kind::Now).await?)
    }

    async fn send(&self, mail: &Outgoing) -> Result<Sent> {
        let url = format!("{}/upload/gmail/v1/users/me/messages/send", self.access.service().gmail);
        let call = Call { body: Body::Mail(prepared(mail)?.into()), again: false, ..Call::new(Method::POST, url).with("uploadType", "media") };
        let v = match self.ask(100, Kind::Now, call).await {
            Err(Wrong::Unclear { .. }) => return Ok(Sent::Unsure),
            v => v?,
        };
        let id = v["id"].as_str().map(String::from);
        let header_id = match &id {
            Some(id) => self.header(id, "Message-ID").await.unwrap_or_else(|e| {
                tracing::warn!("a mail was sent, but its Message-ID could not be read: {}", e.code());
                None
            }),
            None => None,
        };
        Ok(Sent::Yes { remote_id: id, header_id: header_id.filter(|h| plain(h) != plain(&mail.header_id)) })
    }

    /// Google may still be busy with it, so wait a minute before asking.
    async fn was_sent(&self, header_id: &str) -> Result<Option<bool>> {
        let id = plain(header_id);
        if id.is_empty() || id.contains(char::is_whitespace) {
            return Ok(None);
        }
        if !self.list(Kind::Now, &format!("rfc822msgid:{id}"), 1, None).await?.0.is_empty() {
            return Ok(Some(true));
        }
        // It may have another id now.
        let (sent, more) = self.list(Kind::Now, "in:sent newer_than:3d", RECENT, None).await?;
        for s in &sent {
            if self.header(s, MARK).await?.is_some_and(|h| plain(&h) == id) {
                return Ok(Some(true));
            }
        }
        Ok(if more.is_some() { None } else { Some(false) })
    }

    async fn wait(&self) -> Result<bool> {
        Ok(false)
    }
}
