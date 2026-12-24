//! IMAP and SMTP.
//!
//! Nothing on the server is changed but the copy of a sent mail. Folders are opened with `EXAMINE`, which cannot change anything.
use super::{Batch, Mail, Outgoing, PageSize, Place, ProviderError, Raw, Result, Sent, hide};
use async_trait::async_trait;
use base64::{Engine, engine::general_purpose::STANDARD};
use bytes::Bytes;
use serde::{Deserialize, Serialize};
use std::{collections::{BTreeMap, HashMap, VecDeque}, fmt, sync::Arc, time::Duration};
use tokio::{sync::Mutex, time::{Instant, timeout}};
use twodb_http::{Connector, Problem};
use wire::{Did, Fail, LARGEST, Reply, Value, Wire, quoted, readable};

mod presets;
mod smtp;
mod wire;
pub use presets::{Preset, presets};
pub(super) use smtp::is_address;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Security {
    /// Encrypted from the start.
    Tls,
    /// Encrypted after asking for it. Without it, nothing is sent.
    StartTls,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Server {
    pub host: String,
    pub port: u16,
    pub security: Security,
    /// SHA-256 of its certificate, if it made that itself. Only for hosts in `TWODB_PRIVATE_HOSTS`.
    #[serde(default)]
    pub fingerprint: Option<String>,
}
impl Server {
    pub fn new(host: &str, port: u16, security: Security) -> Server {
        Server { host: host.into(), port, security, fingerprint: None }
    }
    fn accepting(&self, c: &Connector) -> std::result::Result<Connector, Problem> {
        self.fingerprint.as_ref().map_or_else(|| Ok(c.clone()), |f| c.accept(&self.host, f))
    }
}
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImapAccount {
    pub imap: Server,
    pub smtp: Server,
    pub user: String,
    pub password: String,
}
impl fmt::Debug for ImapAccount {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.debug_struct("ImapAccount").field("imap", &self.imap).field("smtp", &self.smtp).finish_non_exhaustive()
    }
}

/// Why signing in did not work, for the person who types it in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CheckFailed {
    /// `imap` or `smtp`
    pub server: &'static str,
    /// `sign_in.refused`, `server.failed`, or a code of `twodb_http::Connector`
    pub code: String,
    pub message: String,
    /// With `certificate.unknown` of an allowed host: put it into `Server` if the user trusts it.
    pub fingerprint: Option<String>,
}

pub struct Imap {
    connector: Connector,
    account: ImapAccount,
    page: PageSize,
    renew: Duration,
    refused: Refused,
    skip_after: Duration,
    conn: Mutex<Option<Conn>>,
    watch: Mutex<Watch>,
}
#[derive(Default)]
struct Watch {
    conn: Option<Conn>,
    /// UIDVALIDITY and UIDNEXT of the inbox when we last looked.
    known: Option<(u32, u32)>,
}

/// Uses the open connection. If that one broke since the last time, a new one gets a try.
/// While it is in use, it is taken out: if somebody stops waiting in the middle of a command, it is not used again.
macro_rules! on {
    ($me:expr, $c:ident => $what:expr) => {{
        let mut held = $me.conn.lock().await;
        loop {
            let used = held.is_some();
            let mut $c = match held.take() {
                Some(c) => c,
                None => $me.connect().await?,
            };
            let done: Did<_> = async { $c.leave().await?; $what.await }.await;
            match done {
                Err(Fail::Lost(_)) if used => continue,
                Err(e @ Fail::Lost(_)) => break Err(ProviderError::from(e)),
                other => {
                    *held = Some($c);
                    break other.map_err(ProviderError::from);
                }
            }
        }
    }};
}

impl Imap {
    pub fn new(connector: Connector, account: ImapAccount) -> Imap {
        Imap { connector, account, page: PageSize::default(), renew: Duration::from_secs(15 * 60), refused: Refused::default(), skip_after: Duration::from_secs(30 * 60), conn: Mutex::default(), watch: Mutex::default() }
    }
    pub fn pages(self, page: PageSize) -> Imap {
        Imap { page, ..self }
    }
    /// How long one `IDLE` lasts. Servers may end it after 30 minutes; a shorter time also finds connections that died silently.
    pub fn renew_after(self, renew: Duration) -> Imap {
        Imap { renew, ..self }
    }

    /// How long a mail or folder is tried again that the server refuses to give, before the others go on without it.
    /// Only this `Imap` knows since when, so keep it for the next try.
    pub fn skip_after(self, time: Duration) -> Imap {
        // An open connection still has the old time.
        Imap { skip_after: time, conn: Mutex::default(), ..self }
    }

    /// Signs in to both servers.
    pub async fn check(&self) -> std::result::Result<(), CheckFailed> {
        let a = &self.account;
        let mut c = self.connect().await.map_err(|e| failed("imap", &a.imap, e))?;
        if !c.folders().await.map_err(|e| failed("imap", &a.imap, e))?.iter().any(|f| f.role == Role::Inbox) {
            return Err(failed("imap", &a.imap, Fail::Lost("there is no inbox".into())));
        }
        self.smtp().await.map_err(|e| failed("smtp", &a.smtp, e))?;
        Ok(())
    }

    async fn connect(&self) -> Did<Conn> {
        let a = &self.account;
        // Apple wants only the name for IMAP, but the whole address for SMTP.
        let user = if a.imap.host.ends_with(".mail.me.com") { a.user.split('@').next().unwrap_or_default() } else { &a.user };
        let w = Wire::connect(&self.connector, &a.imap, user, &a.password).await.map_err(|e| without_secrets(e, user, &a.password))?;
        Ok(Conn { w, open: None, refused: self.refused.clone(), skip_after: self.skip_after })
    }

    async fn smtp(&self) -> Did<smtp::Smtp> {
        let a = &self.account;
        smtp::Smtp::connect(&self.connector, &a.smtp, &a.user, &a.password).await.map_err(|e| without_secrets(e, &a.user, &a.password))
    }

    /// Puts it into "Sent", if the server did not. Gives its id.
    async fn copy(&self, mail: &Outgoing) -> Result<Option<String>> {
        let bytes = smtp::lines(&mail.bytes);
        on!(self, c => c.save_sent(&mail.header_id, &bytes))
    }
}

fn without_secrets(mut e: Fail, user: &str, password: &str) -> Fail {
    let secrets = [password.to_string(), quoted(password), STANDARD.encode(password), STANDARD.encode(format!("\0{user}\0{password}"))];
    if let Fail::Lost(t) | Fail::No { text: t, .. } | Fail::SignIn(t) | Fail::Other(ProviderError::Refused { why: t } | ProviderError::Connection { why: t }) = &mut e {
        hide(t, &secrets.each_ref().map(|s| &**s));
    }
    e
}

fn failed(server: &'static str, s: &Server, e: Fail) -> CheckFailed {
    let (code, message, fingerprint) = match e {
        Fail::Connect(e) => {
            let print = e.data.as_ref().and_then(|d| d["fingerprint"].as_str()).map(String::from);
            return CheckFailed { server, code: e.code.into(), message: e.message.into(), fingerprint: print };
        }
        Fail::SignIn(said) => {
            let hint = presets().into_iter().find(|p| p.imap.host == s.host || p.smtp.host == s.host).map(|p| format!(" {}", p.hint)).unwrap_or_default();
            ("sign_in.refused", format!("{} did not accept name and password. It said: {said}{hint}", s.host), None)
        }
        Fail::Lost(why) | Fail::No { text: why, .. } => ("server.failed", format!("{}:{} {why}.", s.host, s.port), None),
        Fail::Other(ProviderError::Refused { why }) => ("server.failed", format!("{} said: {why}", s.host), None),
        Fail::Other(e) => ("server.failed", format!("{}: {e}", s.host), None),
    };
    CheckFailed { server, code: code.into(), message, fingerprint }
}

#[async_trait]
impl Mail for Imap {
    async fn new(&self, cursor: Option<&str>) -> Result<Batch> {
        let old: Option<Cursor> = cursor.map(read_token).transpose()?;
        on!(self, c => c.new_mail(old.as_ref(), self.page))
    }
    async fn old(&self, page: Option<&str>) -> Result<Batch> {
        let from: Option<OldPage> = page.map(read_token).transpose()?;
        on!(self, c => c.old_mail(from.clone(), self.page))
    }
    async fn ids(&self, page: Option<&str>) -> Result<(Vec<String>, Option<String>)> {
        on!(self, c => c.ids(page))
    }
    async fn get(&self, remote_id: &str) -> Result<Option<Raw>> {
        let Some((validity, uid, folder)) = read_id(remote_id) else { return Ok(None) };
        on!(self, c => c.get(validity, uid, folder))
    }

    async fn send(&self, mail: &Outgoing) -> Result<Sent> {
        if !self.smtp().await?.send(mail).await? {
            return Ok(Sent::Unsure);
        }
        // It is sent. Whatever happens to the copy must not look as if it was not.
        let remote_id = self.copy(mail).await.unwrap_or_else(|e| {
            tracing::warn!("a sent mail was not copied into the folder for sent mail: {}", e.code());
            None
        });
        Ok(Sent::Yes { remote_id, header_id: None })
    }
    async fn was_sent(&self, header_id: &str) -> Result<Option<bool>> {
        // Not being there proves nothing: the copy is made only after sending.
        Ok(on!(self, c => c.find_sent(header_id))?.map(|_| true))
    }

    async fn wait(&self) -> Result<bool> {
        let mut watch = self.watch.lock().await;
        let mut conn = match watch.conn.take() {
            Some(c) => c,
            None => {
                let mut c = self.connect().await?;
                if !c.w.can("IDLE") {
                    return Ok(false);
                }
                let open = c.open("INBOX").await?.ok_or_else(|| ProviderError::Connection { why: "there is no inbox".into() })?;
                // Without UIDNEXT nothing can be compared, so it is always "maybe".
                let now = open.next.map(|n| (open.validity, n));
                if now.is_none() || watch.known != now {
                    (watch.conn, watch.known) = (Some(c), now);
                    return Ok(true);
                }
                c
            }
        };
        // If the connection breaks, the next call compares with `known`, so nothing is missed.
        if conn.idle(self.renew).await? {
            (watch.conn, watch.known) = (Some(conn), None);
        }
        Ok(true)
    }
}

/// UIDVALIDITY and the next UID of each folder.
#[derive(Serialize, Deserialize)]
struct Cursor {
    folders: BTreeMap<String, (u32, u32)>,
}
#[derive(Clone, Serialize, Deserialize)]
struct OldPage {
    total: u64,
    left: Vec<Left>,
}
/// Mail below this UID was not read yet.
#[derive(Clone, Serialize, Deserialize)]
struct Left {
    folder: String,
    role: Role,
    validity: u32,
    below: u32,
    /// When the next one arrived, if we know.
    at: Option<i64>,
}
fn read_token<T: serde::de::DeserializeOwned>(text: &str) -> Result<T> {
    serde_json::from_str(text).map_err(|_| ProviderError::CursorGone)
}
fn token(t: &impl Serialize) -> String {
    serde_json::to_string(t).expect("plain values")
}
fn id(validity: u32, uid: u32, folder: &str) -> String {
    format!("{validity}.{uid}.{folder}")
}
fn read_id(id: &str) -> Option<(u32, u32, &str)> {
    let mut p = id.splitn(3, '.');
    Some((p.next()?.parse().ok()?, p.next()?.parse().ok()?, p.next()?))
}

/// In the order in which they are read: a mail that is in several folders belongs to the first one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
enum Role {
    Inbox,
    Sent,
    Spam,
    Trash,
    Other,
    /// Drafts, and views that show the mail of other folders again.
    Skip,
}
#[derive(Debug, Clone, PartialEq)]
struct Folder {
    name: String,
    role: Role,
}

/// What a folder is called if the server does not mark it. The first ones are preferred.
const NAMES: [(Role, &str, &[&str]); 5] = [
    (Role::Sent, "\\SENT", &["sent", "sent items", "sent messages", "sent mail", "gesendet", "gesendete elemente", "gesendete objekte", "éléments envoyés", "messages envoyés", "envoyés", "elementos enviados", "enviados", "posta inviata", "inviata", "inviati", "verzonden items", "verzonden", "skickat", "wysłane", "отправленные"]),
    (Role::Spam, "\\JUNK", &["junk", "spam", "junk e-mail", "junk email", "junk mail", "bulk mail", "bulk", "spamverdacht", "courrier indésirable", "indésirables", "correo no deseado", "posta indesiderata", "ongewenste e-mail", "спам"]),
    (Role::Trash, "\\TRASH", &["trash", "deleted items", "deleted messages", "deleted", "bin", "papierkorb", "gelöschte elemente", "gelöschte objekte", "corbeille", "éléments supprimés", "papelera", "elementos eliminados", "cestino", "prullenbak", "verwijderde items", "papperskorgen", "kosz", "корзина"]),
    (Role::Skip, "\\DRAFTS", &["drafts", "draft", "entwürfe", "brouillons", "borradores", "bozze", "concepten", "utkast", "szkice", "черновики"]),
    (Role::Skip, "\\ALL", &["all mail", "alle nachrichten"]),
];
/// From name, separator and marks.
fn roles(found: Vec<(String, Option<String>, Vec<String>)>) -> Vec<Folder> {
    let has = |marks: &[String], m: &str| marks.iter().any(|x| x == m);
    let mut out: Vec<(Folder, String)> = vec![];
    for (name, separator, marks) in &found {
        if has(marks, "\\NOSELECT") || has(marks, "\\NONEXISTENT") {
            continue;
        }
        let role = if name.eq_ignore_ascii_case("INBOX") {
            Role::Inbox
        } else if ["\\FLAGGED", "\\IMPORTANT"].iter().any(|m| has(marks, m)) {
            Role::Skip
        } else {
            NAMES.iter().find(|(_, mark, _)| has(marks, mark)).map_or(Role::Other, |(role, ..)| *role)
        };
        let readable = readable(name).to_lowercase();
        let mut parts: Vec<&str> = match separator.as_deref().filter(|s| !s.is_empty()) {
            Some(s) => readable.split(s).collect(),
            None => vec![&readable],
        };
        if parts.len() == 2 && ["inbox", "[gmail]", "[google mail]"].contains(&parts[0]) {
            parts.remove(0);
        }
        // "Projects/Sent" is a folder of the user.
        let plain = if parts.len() == 1 { parts[0].to_string() } else { String::new() };
        out.push((Folder { name: name.clone(), role }, plain));
    }
    for (role, mark, names) in NAMES {
        if found.iter().any(|(_, _, marks)| has(marks, mark)) {
            continue;
        }
        for name in names {
            out.iter_mut().filter(|(f, plain)| f.role == Role::Other && plain == name).for_each(|(f, _)| f.role = role);
        }
    }
    let rank = |plain: &str| NAMES.iter().find_map(|(.., n)| n.iter().position(|n| *n == plain)).unwrap_or(usize::MAX);
    out.sort_by_cached_key(|(f, plain)| (f.role, rank(plain), f.name.clone()));
    out.into_iter().map(|(f, _)| f).collect()
}

struct Conn {
    w: Wire,
    /// The folder that is open.
    open: Option<(String, Open)>,
    refused: Refused,
    skip_after: Duration,
}
/// Mails and folders that the server did not give us, and since when.
type Refused = Arc<std::sync::Mutex<HashMap<String, Instant>>>;
#[derive(Debug, Clone, Copy, Default)]
struct Open {
    validity: u32,
    next: Option<u32>,
    mails: u32,
}
#[derive(Debug, Clone, Copy)]
struct Entry {
    uid: u32,
    at: i64,
    size: u64,
}
/// Nobody has more folders than this.
const FOLDERS: usize = 10_000;
/// `below` of a folder that did not tell anything yet.
const UNKNOWN: u32 = 0;

impl Conn {
    /// Whether the server has refused this for so long that we go on without it.
    fn gives_up(&self, what: String, times: u32) -> bool {
        let mut refused = self.refused.lock().unwrap();
        refused.entry(what).or_insert_with(Instant::now).elapsed() >= self.skip_after * times
    }

    /// Closes the open folder: servers may say nothing about new mail in it.
    async fn leave(&mut self) -> Did<()> {
        if self.open.take().is_some() {
            self.w.run("CLOSE", |_| {}).await?;
        }
        Ok(())
    }

    /// Without those that are skipped.
    async fn folders(&mut self) -> Did<Vec<Folder>> {
        let mut found = vec![];
        let mut each = |r: &Reply| {
            if let Reply::Data(v) = r && v.len() >= 4 && v[0].is("LIST") {
                let marks = v[1].list().iter().filter_map(|m| Some(m.text()?.to_uppercase())).collect();
                match v[3].text() {
                    _ if found.len() >= FOLDERS => {}
                    // It could not be written into a command.
                    Some(name) if !name.contains(|c: char| c.is_control()) => found.push((name.to_string(), v[2].text().filter(|s| *s != "NIL").map(String::from), marks)),
                    _ => tracing::warn!("a folder was skipped, as its name cannot be read"),
                }
            }
        };
        let marks = self.w.can("SPECIAL-USE") && self.w.can("LIST-EXTENDED");
        let done = if marks { self.w.run("LIST \"\" \"*\" RETURN (SPECIAL-USE)", &mut each).await } else { Err(Fail::No { code: String::new(), text: String::new() }) };
        if let Err(Fail::No { .. }) = done {
            self.w.run("LIST \"\" \"*\"", &mut each).await?;
        } else {
            done?;
        }
        found.sort();
        found.dedup_by(|a, b| a.0 == b.0);
        Ok(roles(found).into_iter().filter(|f| f.role != Role::Skip).collect())
    }

    /// `None`: the server does not tell, e.g. because we may not read it.
    async fn status(&mut self, folder: &str) -> Did<Option<Open>> {
        let mut is = Open::default();
        let done = self.w.run(&format!("STATUS {} (MESSAGES UIDNEXT UIDVALIDITY)", quoted(folder)), |r| {
            if let Reply::Data(v) = r && v[0].is("STATUS") && let Some(Value::List(l)) = v.last() {
                for p in l.chunks_exact(2) {
                    match p[0].text().unwrap_or_default().to_uppercase().as_str() {
                        "MESSAGES" => is.mails = p[1].number().unwrap_or(0),
                        "UIDNEXT" => is.next = p[1].number().filter(|n| *n > 0),
                        "UIDVALIDITY" => is.validity = p[1].number().unwrap_or(0),
                        _ => {}
                    }
                }
            }
        }).await;
        match done {
            Ok(_) => {}
            Err(Fail::No { .. }) => {
                tracing::warn!("a folder was skipped for now, as the server tells nothing about it");
                return Ok(None);
            }
            Err(e) => return Err(e),
        }
        if is.next.is_none() {
            // An old server. The highest number tells the same.
            let open = match self.open(folder).await {
                Ok(Some(o)) => o,
                Ok(None) | Err(Fail::No { .. }) => {
                    tracing::warn!("a folder was skipped for now, as it cannot be opened");
                    return Ok(None);
                }
                Err(e) => return Err(e),
            };
            let highest = if open.next.is_none() && open.mails > 0 { self.listing("*", None).await?.iter().map(|e| e.uid).max() } else { None };
            is = Open { next: open.next.or(Some(highest.map_or(1, |h| h.saturating_add(1)))), ..open };
            self.leave().await?;
        }
        Ok(Some(is))
    }

    /// For reading only. `None`: it does not exist any more, or we may not read it.
    async fn open(&mut self, folder: &str) -> Did<Option<Open>> {
        if let Some((name, open)) = &self.open && name == folder {
            return Ok(Some(*open));
        }
        self.open = None;
        let mut is = Open::default();
        let done = self.w.run(&format!("EXAMINE {}", quoted(folder)), |r| match r {
            Reply::Data(v) if v.len() > 1 && v[1].is("EXISTS") => is.mails = v[0].number().unwrap_or(0),
            Reply::State { code, .. } => match code.split_once(' ') {
                Some(("UIDVALIDITY", n)) => is.validity = n.parse().unwrap_or(0),
                Some(("UIDNEXT", n)) => is.next = n.parse().ok().filter(|n| *n > 0),
                _ => {}
            },
            _ => {}
        }).await;
        match done {
            Ok(_) => {
                self.refused.lock().unwrap().remove(folder);
                self.open = Some((folder.into(), is));
                Ok(Some(is))
            }
            Err(Fail::No { code, .. }) if code == "NONEXISTENT" || code == "NOPERM" => Ok(None),
            Err(e @ Fail::No { .. }) => if self.folders().await?.iter().any(|f| f.name == folder) { Err(e) } else { Ok(None) },
            Err(e) => Err(e),
        }
    }

    /// What is there, without the mails themselves. Everything else in the reply is left out, as servers may add changes of other mails.
    async fn listing(&mut self, uids: &str, range: Option<(u32, u32)>) -> Did<Vec<Entry>> {
        let mut found = vec![];
        self.w.run(&format!("UID FETCH {uids} (UID INTERNALDATE RFC822.SIZE)"), |r| {
            if let Some(m) = Fetched::read(r) && let (Some(uid), Some(size)) = (m.uid, m.size) && range.is_none_or(|(low, high)| (low..=high).contains(&uid)) {
                found.push(Entry { uid, at: m.at.unwrap_or(0), size });
            }
        }).await?;
        found.sort_by_key(|e| e.uid);
        found.dedup_by_key(|e| e.uid);
        Ok(found)
    }
    /// The next ones above or below, in the order of their numbers. Numbers have gaps, so it looks further and further.
    /// Also gives the last number it looked at.
    async fn next(&mut self, low: u32, high: u32, wanted: usize, down: bool) -> Did<(Vec<Entry>, u32)> {
        let (mut low, mut high, mut width) = (low, high, wanted.clamp(1, 1000) as u32 * 2);
        loop {
            let mut part = if down { (high.saturating_sub(width - 1).max(low), high) } else { (low, low.saturating_add(width - 1).min(high)) };
            let found = if part.1 - part.0 < 10_000 {
                self.listing(&format!("{}:{}", part.0, part.1), Some(part)).await?
            } else {
                // After a large gap there may be a great many, so only their numbers are asked for, and then the nearest ones.
                let mut uids = self.search(&format!("UID {}:{}", part.0, part.1)).await?;
                uids.retain(|u| (part.0..=part.1).contains(u));
                uids.sort();
                uids.dedup();
                let most = wanted.clamp(1, 1000);
                if uids.len() > most {
                    if down { uids.drain(..uids.len() - most); part.0 = uids[0] } else { uids.truncate(most); part.1 = uids[most - 1] }
                }
                let uids: Vec<_> = uids.iter().map(u32::to_string).collect();
                if uids.is_empty() { vec![] } else { self.listing(&uids.join(","), Some(part)).await? }
            };
            let end = if down { part.0 } else { part.1 };
            if !found.is_empty() || (down && end <= low) || (!down && end >= high) {
                return Ok((found, end));
            }
            if down { high = end - 1 } else { low = end + 1 }
            width = width.saturating_mul(8);
        }
    }

    /// Reads mails of the open folder.
    async fn read(&mut self, folder: &str, role: Role, wanted: &[Entry]) -> Did<Vec<Raw>> {
        let mut found = HashMap::new();
        let validity = self.open.as_ref().map_or(0, |(_, o)| o.validity);
        for group in wanted.chunk_by(|a, b| a.size <= LARGEST as u64 && b.size <= LARGEST as u64) {
            match self.bodies(group, &mut found).await {
                // Maybe one of them is broken there. The others are not to suffer.
                Err(Fail::No { .. }) => {
                    let mut refused = vec![];
                    for one in group {
                        match self.bodies(std::slice::from_ref(one), &mut found).await {
                            Err(e @ Fail::No { .. }) => refused.push((one.uid, ProviderError::from(e))),
                            other => other?,
                        }
                    }
                    // If it gives us others, it is not the server. Otherwise the server gets some time, and more if it is about many.
                    let works = refused.len() < group.len();
                    let times = if refused.len() < 5 { 1 } else { 24 };
                    let mut stop = None;
                    for (uid, e) in refused {
                        if works || self.gives_up(id(validity, uid, folder), times) {
                            tracing::warn!("a mail was skipped, as the server cannot read it: {}", e.code());
                        } else {
                            stop = stop.or(Some(e));
                        }
                    }
                    if let Some(e) = stop {
                        return Err(Fail::Other(e));
                    }
                }
                other => other?,
            }
        }
        self.refused.lock().unwrap().retain(|what, _| !read_id(what).is_some_and(|(v, uid, f)| v == validity && f == folder && found.contains_key(&uid)));
        Ok(wanted.iter().filter_map(|e| {
            let (bytes, flags, at) = found.remove(&e.uid)?;
            let has = |f: &str| flags.iter().any(|x| x.eq_ignore_ascii_case(f));
            let place = match role {
                _ if has("\\Deleted") => Place::Trash,
                Role::Inbox => Place::Inbox,
                Role::Sent => Place::Sent,
                Role::Spam => Place::Spam,
                Role::Trash => Place::Trash,
                Role::Other | Role::Skip => Place::Archive,
            };
            Some(Raw { remote_id: id(validity, e.uid, folder), bytes, place, at: at.unwrap_or(e.at), read: has("\\Seen") })
        }).collect())
    }
    async fn bodies(&mut self, wanted: &[Entry], found: &mut HashMap<u32, (Bytes, Vec<String>, Option<i64>)>) -> Did<()> {
        let uids: Vec<_> = wanted.iter().map(|e| e.uid.to_string()).collect();
        let part = if wanted.iter().any(|e| e.size > LARGEST as u64) { format!("<0.{LARGEST}>") } else { String::new() };
        let bytes = wanted.iter().map(|e| (e.size as usize).min(LARGEST)).sum();
        self.w.run_large(&format!("UID FETCH {} (UID FLAGS INTERNALDATE BODY.PEEK[]{part})", uids.join(",")), bytes, |r| {
            if let Some(Fetched { uid: Some(uid), body: Some(body), flags, at, .. }) = Fetched::read(r) && wanted.iter().any(|e| e.uid == uid) {
                found.insert(uid, (body, flags, at));
            }
        }).await.map(|_| ())
    }

    async fn new_mail(&mut self, cursor: Option<&Cursor>, page: PageSize) -> Did<Batch> {
        let mut now = Cursor { folders: BTreeMap::new() };
        let mut batch = Batch::default();
        let (mut bytes, mut full) = (0, false);
        for Folder { name, role } in self.folders().await? {
            let before = cursor.and_then(|c| c.folders.get(&name)).copied();
            self.leave().await?;
            let Some(is) = self.status(&name).await? else {
                // If it is not in the cursor, it counts as a new folder as soon as it can be read.
                now.folders.extend(before.map(|b| (name, b)));
                continue;
            };
            let next = is.next.unwrap_or(1);
            let mut from = match (cursor, before) {
                (None, _) => next,
                (_, Some((validity, _))) if validity != is.validity => return Err(Fail::Other(ProviderError::CursorGone)),
                (_, Some((_, from))) => from,
                // Made since then, maybe with mail that was moved there.
                (_, None) => 1,
            };
            full |= from < next && batch.mails.len() >= page.mails.max(1);
            while from < next && !full {
                match self.open(&name).await {
                    // One folder must not stop all others. It keeps its place, for the next time.
                    Ok(None) | Err(Fail::No { .. }) => {
                        tracing::warn!("a folder was skipped for now, as it cannot be opened");
                        break;
                    }
                    Ok(Some(o)) if o.validity != is.validity => return Err(Fail::Other(ProviderError::CursorGone)),
                    Ok(Some(_)) => {}
                    Err(e) => return Err(e),
                }
                let room = page.mails.saturating_sub(batch.mails.len()).max(1);
                let (found, end) = match self.next(from, next - 1, room, false).await {
                    Err(Fail::No { .. }) => {
                        tracing::warn!("a folder was skipped for now, as it cannot be read");
                        break;
                    }
                    other => other?,
                };
                let mut take = vec![];
                for e in &found {
                    let first = batch.mails.is_empty() && take.is_empty();
                    if !first && (batch.mails.len() + take.len() >= page.mails || bytes + e.size > page.bytes) {
                        full = true;
                        break;
                    }
                    bytes += e.size;
                    take.push(*e);
                }
                from = if full { take.last().map_or(from, |e| e.uid + 1) } else { end.saturating_add(1) };
                batch.mails.extend(self.read(&name, role, &take).await?);
            }
            now.folders.insert(name, (is.validity, from));
        }
        batch.cursor = Some(token(&now));
        batch.next = batch.cursor.clone().filter(|_| full);
        Ok(batch)
    }

    /// Always the newest that is left in any folder. Within a folder, the order is that of its numbers, which is nearly always that of the time.
    async fn old_mail(&mut self, page: Option<OldPage>, size: PageSize) -> Did<Batch> {
        let mut p = match page {
            Some(p) => p,
            None => {
                let mut p = OldPage { total: 0, left: vec![] };
                for Folder { name, role } in self.folders().await? {
                    match self.status(&name).await? {
                        Some(is) if is.mails == 0 => {}
                        Some(is) => {
                            p.total += u64::from(is.mails);
                            p.left.push(Left { folder: name, role, validity: is.validity, below: is.next.unwrap_or(1), at: None });
                        }
                        // Maybe only for now.
                        None => p.left.push(Left { folder: name, role, validity: 0, below: UNKNOWN, at: None }),
                    }
                }
                p
            }
        };
        let mut lists: HashMap<String, VecDeque<Entry>> = HashMap::new();
        let mut chosen: Vec<(String, Role, Entry)> = vec![];
        let mut bytes = 0;
        let mut validities: HashMap<String, u32> = HashMap::new();
        // Folders that cannot be read now, although they are there. They come last, so that they do not stop the others.
        let mut closed: HashMap<String, Fail> = HashMap::new();
        while chosen.len() < size.mails.max(1) {
            // Look where we do not know what comes next.
            let mut i = 0;
            while i < p.left.len() {
                let l = &mut p.left[i];
                if l.at.is_none() && !closed.contains_key(&l.folder) {
                    let mut found = vec![];
                    if l.below != 1 {
                        match self.open(&l.folder).await {
                            Ok(Some(o)) if l.below != UNKNOWN && o.validity != l.validity => return Err(Fail::Other(ProviderError::CursorGone)),
                            Ok(Some(o)) => {
                                if l.below == UNKNOWN {
                                    p.total += u64::from(o.mails);
                                    (l.validity, l.below) = (o.validity, o.next.unwrap_or(u32::MAX));
                                }
                                if l.below > 1 {
                                    match self.next(1, l.below - 1, size.mails, true).await {
                                        Err(e @ Fail::No { .. }) if !self.gives_up(format!("list {}", l.folder), 24) => {
                                            closed.insert(l.folder.clone(), e);
                                            i += 1;
                                            continue;
                                        }
                                        Err(Fail::No { .. }) => tracing::warn!("a folder was skipped, as it cannot be read"),
                                        other => {
                                            found = other?.0;
                                            self.refused.lock().unwrap().remove(&format!("list {}", l.folder));
                                        }
                                    }
                                }
                                validities.insert(l.folder.clone(), o.validity);
                            }
                            Ok(None) => {}
                            // It never told anything, so probably it never will.
                            Err(Fail::No { .. }) if l.below == UNKNOWN && self.gives_up(l.folder.clone(), 1) => tracing::warn!("a folder was skipped, as it cannot be opened"),
                            Err(e @ Fail::No { .. }) => {
                                closed.insert(l.folder.clone(), e);
                                i += 1;
                                continue;
                            }
                            Err(e) => return Err(e),
                        }
                    }
                    let Some(newest) = found.last() else {
                        p.left.remove(i);
                        continue;
                    };
                    l.at = Some(newest.at);
                    lists.insert(l.folder.clone(), found.into());
                }
                i += 1;
            }
            // The first of several, so the inbox before others.
            let Some(l) = p.left.iter_mut().rev().filter(|l| !closed.contains_key(&l.folder)).max_by_key(|l| l.at) else { break };
            let Some(list) = lists.get_mut(&l.folder) else {
                l.at = None;
                continue;
            };
            let Some(e) = list.back().copied() else {
                l.at = None;
                continue;
            };
            if !chosen.is_empty() && bytes + e.size > size.bytes {
                break;
            }
            list.pop_back();
            bytes += e.size;
            chosen.push((l.folder.clone(), l.role, e));
            l.below = e.uid;
            l.at = list.back().map(|e| e.at);
        }
        if chosen.is_empty() && let Some(e) = closed.into_values().next() {
            return Err(e);
        }
        let mut mails: HashMap<String, Raw> = HashMap::new();
        let mut ids = vec![];
        let mut folders: Vec<_> = chosen.iter().map(|(f, r, _)| (f.clone(), *r)).collect();
        folders.sort_by_key(|(f, _)| f.clone());
        folders.dedup();
        for (folder, role) in folders {
            let wanted: Vec<_> = chosen.iter().filter(|(f, ..)| *f == folder).map(|(.., e)| *e).collect();
            if let Some(o) = self.open(&folder).await? {
                if validities.get(&folder) != Some(&o.validity) {
                    return Err(Fail::Other(ProviderError::CursorGone));
                }
                ids.extend(wanted.iter().map(|e| (folder.clone(), e.uid, id(o.validity, e.uid, &folder))));
                mails.extend(self.read(&folder, role, &wanted).await?.into_iter().map(|m| (m.remote_id.clone(), m)));
            }
        }
        let ids: HashMap<_, _> = ids.into_iter().map(|(f, u, i)| ((f, u), i)).collect();
        let mails = chosen.into_iter().filter_map(|(f, _, e)| mails.remove(ids.get(&(f, e.uid))?)).collect();
        p.left.retain(|l| l.below != 1);
        Ok(Batch { mails, total: Some(p.total), next: (!p.left.is_empty()).then(|| token(&p)), cursor: None })
    }

    /// One folder for each page.
    async fn ids(&mut self, done: Option<&str>) -> Did<(Vec<String>, Option<String>)> {
        let mut folders: Vec<_> = self.folders().await?.into_iter().map(|f| f.name).filter(|f| done.is_none_or(|d| &**f > d)).collect();
        folders.sort();
        let Some(folder) = folders.first() else { return Ok((vec![], None)) };
        let mut ids = vec![];
        match self.open(folder).await {
            Ok(Some(open)) => ids = self.search("ALL").await?.into_iter().map(|u| id(open.validity, u, folder)).collect(),
            Ok(None) => {}
            Err(Fail::No { .. }) if self.gives_up(folder.clone(), 1) => tracing::warn!("a folder was skipped, as it cannot be opened"),
            Err(e) => return Err(e),
        }
        Ok((ids, (folders.len() > 1).then(|| folder.clone())))
    }
    async fn search(&mut self, what: &str) -> Did<Vec<u32>> {
        let mut uids = vec![];
        self.w.run(&format!("UID SEARCH {what}"), |r| {
            if let Reply::Data(v) = r && v[0].is("SEARCH") {
                uids.extend(v[1..].iter().filter_map(Value::number::<u32>));
            }
        }).await?;
        Ok(uids)
    }

    async fn get(&mut self, validity: u32, uid: u32, folder: &str) -> Did<Option<Raw>> {
        let Some(role) = self.folders().await?.into_iter().find(|f| f.name == folder).map(|f| f.role) else { return Ok(None) };
        if self.open(folder).await?.is_none_or(|o| o.validity != validity) {
            return Ok(None);
        }
        let found = self.listing(&uid.to_string(), Some((uid, uid))).await?;
        Ok(self.read(folder, role, &found).await?.pop())
    }

    /// Its id, if it is in "Sent".
    async fn find_sent(&mut self, header_id: &str) -> Did<Option<String>> {
        let header_id = header_id.trim().trim_matches(['<', '>']);
        if header_id.is_empty() || header_id.contains(|c: char| c.is_control() || !c.is_ascii()) {
            return Ok(None);
        }
        for f in self.folders().await?.into_iter().filter(|f| f.role == Role::Sent) {
            if let Some(o) = self.open(&f.name).await? && let Some(uid) = self.search(&format!("HEADER Message-ID {}", quoted(header_id))).await?.first() {
                return Ok(Some(id(o.validity, *uid, &f.name)));
            }
        }
        Ok(None)
    }
    async fn save_sent(&mut self, header_id: &str, bytes: &[u8]) -> Did<Option<String>> {
        // These do it themselves, sometimes a little later. Of others we only find out by looking.
        let greeting = self.w.greeting.to_lowercase();
        let own = self.w.can("X-GM-EXT-1") || ["gluon", "proton mail bridge", "microsoft exchange"].iter().any(|s| greeting.contains(s));
        let there = self.find_sent(header_id).await?;
        if own || there.is_some() {
            return Ok(there);
        }
        let Some(f) = self.folders().await?.into_iter().find(|f| f.role == Role::Sent) else {
            return Err(Fail::Other(ProviderError::Refused { why: "there is no such folder".into() }));
        };
        self.leave().await?;
        let code = self.w.run_with(&format!("APPEND {} (\\Seen) {{{}}}", quoted(&f.name), bytes.len()), bytes, |_| {}).await?;
        // UIDPLUS tells the number. Otherwise we look for it.
        let words: Vec<_> = code.split(' ').collect();
        if let ["APPENDUID", validity, uid] = words[..] && let (Ok(validity), Ok(uid)) = (validity.parse(), uid.parse()) {
            return Ok(Some(id(validity, uid, &f.name)));
        }
        Ok(self.find_sent(header_id).await.unwrap_or(None))
    }

    /// Waits for new mail in the open folder. `false`: the connection is not to be used again, but there is new mail.
    async fn idle(&mut self, renew: Duration) -> Did<bool> {
        let mut count = self.open.as_ref().map_or(0, |(_, o)| o.mails);
        let mut fresh = false;
        let mut look = |r: &Reply| {
            if let Reply::Data(v) = r && v.len() > 1 && let Some(n) = v[0].number::<u32>() {
                if v[1].is("EXPUNGE") {
                    count = count.saturating_sub(1);
                } else if v[1].is("EXISTS") {
                    fresh |= n > count;
                    count = n;
                }
            }
            fresh
        };
        // What came since the last time.
        self.w.run("NOOP", |r| { look(r); }).await?;
        while !look(&Reply::GoOn) {
            let tag = self.w.send("IDLE").await?;
            let until = Instant::now() + renew;
            while let Ok(ready) = timeout(until.saturating_duration_since(Instant::now()), self.w.ready()).await {
                ready?;
                match self.w.reply().await? {
                    Reply::State { tag: t, code, text, .. } if t == tag => return Err(Fail::No { code, text }),
                    r => if look(&r) { break },
                }
            }
            let end = async { self.w.write(b"DONE\r\n").await?; self.w.finish(&tag, |r| { look(r); }).await };
            match end.await {
                Err(Fail::Lost(_)) if look(&Reply::GoOn) => return Ok(false),
                other => other?,
            };
        }
        if let Some((_, o)) = &mut self.open {
            o.mails = count;
        }
        Ok(true)
    }
}

#[derive(Default)]
struct Fetched {
    uid: Option<u32>,
    at: Option<i64>,
    size: Option<u64>,
    flags: Vec<String>,
    body: Option<Bytes>,
}
impl Fetched {
    fn read(r: &Reply) -> Option<Fetched> {
        let Reply::Data(v) = r else { return None };
        if v.len() < 3 || !v[1].is("FETCH") {
            return None;
        }
        let mut f = Fetched::default();
        for p in v[2].list().chunks_exact(2) {
            let name = p[0].text().unwrap_or_default().to_uppercase();
            match &*name {
                "UID" => f.uid = p[1].number(),
                "RFC822.SIZE" => f.size = p[1].number(),
                "INTERNALDATE" => f.at = p[1].text().and_then(|t| chrono::DateTime::parse_from_str(t.trim(), "%e-%b-%Y %H:%M:%S %z").ok()).map(|t| t.timestamp_millis()),
                "FLAGS" => f.flags = p[1].list().iter().filter_map(|x| x.text().map(String::from)).collect(),
                n if n.starts_with("BODY[]") => if let Value::Text(b) = &p[1] { f.body = Some(b.clone()) },
                _ => {}
            }
        }
        Some(f)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn found(all: &[(&str, &str, &[&str])]) -> Vec<(String, Role)> {
        roles(all.iter().map(|(n, s, m)| (n.to_string(), Some(s.to_string()), m.iter().map(|m| m.to_uppercase()).collect())).collect()).into_iter().map(|f| (f.name, f.role)).collect()
    }
    fn is(all: &[(&str, Role)]) -> Vec<(String, Role)> {
        all.iter().map(|(n, r)| (n.to_string(), *r)).collect()
    }

    #[test]
    fn which_folder_is_what() {
        use Role::*;
        // The marks count, not the names.
        assert_eq!(
            found(&[("Sent", "/", &[]), ("X", "/", &["\\Sent"]), ("Spam", "/", &["\\HasNoChildren"]), ("[Gmail]", "/", &["\\Noselect"]), ("[Gmail]/All Mail", "/", &["\\All"]), ("[Gmail]/Starred", "/", &["\\Flagged"]), ("inbox", "/", &[]), ("Drafts", "/", &["\\Drafts"])]),
            is(&[("inbox", Inbox), ("X", Sent), ("Spam", Spam), ("Sent", Other), ("Drafts", Skip), ("[Gmail]/All Mail", Skip), ("[Gmail]/Starred", Skip)])
        );
        // Without marks, by name, also inside the inbox and in other languages.
        assert_eq!(
            found(&[("INBOX", ".", &[]), ("INBOX.Entw&APw-rfe", ".", &[]), ("INBOX.Papierkorb", ".", &[]), ("Projects.Sent", ".", &[]), ("Sent Items", ".", &[]), ("INBOX.Sent", ".", &[]), ("Bulk", ".", &[])]),
            is(&[("INBOX", Inbox), ("INBOX.Sent", Sent), ("Sent Items", Sent), ("Bulk", Spam), ("INBOX.Papierkorb", Trash), ("Projects.Sent", Other), ("INBOX.Entw&APw-rfe", Skip)])
        );
    }
    #[test]
    fn ids() {
        assert_eq!(read_id(&id(7, 9, "a.b.1")), Some((7, 9, "a.b.1")));
        for wrong in ["", "1", "1.2", "a.1.x", "1.b.x"] {
            assert_eq!(read_id(wrong), None);
        }
    }
    #[test]
    fn secrets_are_not_printed() {
        let s = Server::new("h", 1, Security::Tls);
        let text = format!("{:?}", ImapAccount { imap: s.clone(), smtp: s, user: "me".into(), password: "secret".into() });
        assert!(!text.contains("secret") && !text.contains("me\""), "{text}");
    }
}
