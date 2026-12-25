//! Who may come in. The only place that knows how: other ways of signing in belong here.
use super::{Worker, apps};
use axum::http::{HeaderMap, header};
use decode_api::CheckTicket;
use serde_json::json;
use std::{
    fs::{self, OpenOptions},
    io::{self, Write},
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::Path,
    time::Duration,
};
use subtle::ConstantTimeEq;
use tokio::time::timeout;
use twodb_contract::{Error, Result, UserId};
use worker_api::{SignIn, SignedIn};

pub(super) struct Door {
    key: String,
    /// Web pages that may connect. Apps send no `Origin`.
    origins: Vec<String>,
}
/// Somebody who was let in.
#[derive(Clone, Default)]
pub(super) struct Caller {
    /// Told by the app, only for showing it.
    pub device: Option<String>,
    /// On another machine: the hash of its key, see [`super::apps`].
    pub app: Option<String>,
}
/// The name of a device, as somebody may have made it up.
fn named(device: Option<String>) -> Option<String> {
    device.map(|d| d.trim().chars().filter(|c| !c.is_control()).take(100).collect()).filter(|d: &String| !d.is_empty())
}

impl Door {
    pub fn new(key: String, origins: Vec<String>) -> Self {
        Door { key, origins }
    }
    pub fn origin(&self, headers: &HeaderMap) -> Result<()> {
        let mut all = headers.get_all(header::ORIGIN).iter();
        // Browsers always send it, and a page cannot leave it out.
        if all.all(|o| self.origins.iter().any(|known| known.as_bytes() == o.as_bytes())) {
            return Ok(());
        }
        Err(Error::new("wrong_origin", "Other web pages cannot use this."))
    }
    /// `None`: there is no key in the headers.
    pub fn header(&self, headers: &HeaderMap) -> Result<Option<Caller>> {
        let Some(v) = headers.get(header::AUTHORIZATION) else { return Ok(None) };
        let key = v.to_str().ok().and_then(|v| v.strip_prefix("Bearer "));
        self.key(key.unwrap_or_default().trim(), None).map(Some)
    }
    pub fn key(&self, key: &str, device: Option<String>) -> Result<Caller> {
        if !bool::from(key.as_bytes().ct_eq(self.key.as_bytes())) {
            return Err(Error::new("key.invalid", "The key is wrong. `twodb-worker key` shows it."));
        }
        Ok(Caller { device: named(device), app: None })
    }
}

/// Ends the connection of an app that has to show a new ticket.
pub(super) const TICKET: &str = "worker.ticket_required";
/// How long the hub may take to say something.
const HUB: Duration = Duration::from_secs(10);
/// The hub gives nobody else a ticket. This is for the day when it does.
fn only_owner(who: UserId, owner: UserId) -> Result<()> {
    if who == owner { Ok(()) } else { Err(Error::new("forbidden", "This worker belongs to somebody else.")) }
}
fn ticket() -> Error {
    Error::new(TICKET, "The hub has to confirm once more who this is.")
}

impl Worker {
    /// Somebody on this machine shows the key of the worker.
    pub(super) fn here(&self, s: SignIn) -> Result<(Caller, SignedIn)> {
        let caller = self.0.door.key(s.key.as_deref().unwrap_or_default(), s.device)?;
        Ok((caller, SignedIn { worker: self.info(), key: None }))
    }
    /// Somebody on another machine shows a ticket, or a key that came with an earlier one. `app`: who it was until now.
    pub(super) async fn from_elsewhere(&self, s: SignIn, app: Option<String>) -> Result<(Caller, SignedIn)> {
        let hub = &self.0.together.hub;
        let (Some(me), Some(w)) = (hub.worker(), hub.workspace()) else {
            return Err(Error::new("worker.no_hub", "This worker is not signed in to a server, so nobody can come in from elsewhere."));
        };
        let me = me.to_string();
        let app = app.or_else(|| s.key.as_deref().map(apps::hash));
        let caller = |app| Caller { device: named(s.device), app: Some(app) };
        if let Some(t) = s.ticket {
            let user = timeout(HUB, w.call_in(CheckTicket { ticket: t }, &[])).await.unwrap_or_else(|_| Err(Error::new("server.unreachable", "The server does not answer.")));
            match user {
                Ok(user) => {
                    only_owner(user, w.home().user)?;
                    let (app, key) = self.0.apps.confirm(app, s.keep, &me, apps::now())?;
                    return Ok((caller(app), SignedIn { worker: self.info(), key }));
                }
                // The app reached the hub, but we do not. Then its key has to do.
                Err(e) if e.code.starts_with("server.") => {}
                Err(e) => return Err(e),
            }
        }
        let app = app.ok_or_else(ticket)?;
        if self.still_counts(&app).await { Ok((caller(app), SignedIn { worker: self.info(), key: None })) } else { Err(ticket()) }
    }
    /// Whether it could come back.
    pub(super) fn has_app(&self, app: &str) -> bool {
        self.0.together.hub.worker().is_some_and(|me| self.0.apps.confirmed(app, &me.to_string(), apps::now()).is_some())
    }
    /// Without a new ticket only for a few minutes, or while there is no way to the hub: then nobody could get one checked.
    pub(super) async fn still_counts(&self, app: &str) -> bool {
        let hub = &self.0.together.hub;
        let (Some(me), Some(w)) = (hub.worker(), hub.workspace()) else { return false };
        match self.0.apps.confirmed(app, &me.to_string(), apps::now()) {
            None => false,
            Some(at) if apps::now() - at < apps::FRESH => true,
            Some(_) => match timeout(HUB, w.call_json_in("kernel.me", json!({}), &[])).await {
                Ok(r) => r.is_err_and(|e| e.code.starts_with("server.")),
                Err(_) => true,
            },
        }
    }
}

/// The key of this worker, made when it is first needed.
pub fn key(data: &Path) -> io::Result<String> {
    let path = data.join("key");
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).map_err(io::Error::other)?;
    let key = keep(&path, &format!("twk_{}", bytes.map(|b| format!("{b:02x}")).concat()))?;
    if key.len() < 40 {
        return Err(io::Error::other(format!("there is no whole key in {}. Delete this file to get a new one", path.display())));
    }
    if fs::metadata(&path)?.mode() & 0o077 != 0 {
        return Err(io::Error::other(format!("others can read {}. Use `chmod 600`, or delete it to get a new one", path.display())));
    }
    Ok(key)
}
/// What is in this file. If there is none, it gets `new`; when two do this at once, both get the same.
pub(super) fn keep(path: &Path, new: &str) -> io::Result<String> {
    if !path.exists() {
        let part = path.with_extension(format!("new{}", std::process::id()));
        let _ = fs::remove_file(&part);
        let mut f = OpenOptions::new().write(true).create_new(true).mode(0o600).open(&part)?;
        f.write_all(new.as_bytes())?;
        f.sync_all()?;
        // Unlike renaming, this never replaces one.
        let linked = fs::hard_link(&part, path);
        fs::remove_file(&part)?;
        linked.or_else(|e| if e.kind() == io::ErrorKind::AlreadyExists { Ok(()) } else { Err(e) })?;
    }
    Ok(fs::read_to_string(path)?.trim().into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_is_made_once_and_only_for_this_user() {
        let d = tempfile::tempdir().unwrap();
        let first = key(d.path()).unwrap();
        assert!(first.starts_with("twk_") && first.len() == 68);
        assert_eq!(key(d.path()).unwrap(), first);
        assert_eq!(fs::read_dir(d.path()).unwrap().count(), 1);
        assert_eq!(fs::metadata(d.path().join("key")).unwrap().mode() & 0o777, 0o600);
        assert_ne!(key(tempfile::tempdir().unwrap().path()).unwrap(), first);
        // An empty one would let everybody in.
        fs::write(d.path().join("key"), "\n").unwrap();
        key(d.path()).unwrap_err();
        fs::write(d.path().join("key"), &first).unwrap();
        fs::set_permissions(d.path().join("key"), std::os::unix::fs::PermissionsExt::from_mode(0o644)).unwrap();
        key(d.path()).unwrap_err();
    }

    #[test]
    fn a_ticket_of_somebody_else() {
        let (one, other) = (UserId::new(), UserId::new());
        assert!(only_owner(one, one).is_ok());
        assert_eq!(only_owner(other, one).unwrap_err().code, "forbidden");
    }
    #[test]
    fn only_the_right_key_and_known_pages() {
        let door = Door::new("twk_secret".into(), vec!["https://app.example".into()]);
        for wrong in ["", "twk_", "twk_secre", "twk_secrets", "TWK_SECRET", "twk_secret\0"] {
            assert!(door.key(wrong, None).is_err(), "{wrong:?}");
        }
        assert_eq!(door.key("twk_secret", Some(" My\n phone ".into())).unwrap().device.as_deref(), Some("My phone"));
        let headers = |all: &[(&'static str, &'static str)]| {
            let mut h = HeaderMap::new();
            for (k, v) in all {
                h.append(*k, v.parse().unwrap());
            }
            h
        };
        assert!(door.header(&headers(&[])).unwrap().is_none());
        assert!(door.header(&headers(&[("authorization", "Bearer twk_secret")])).unwrap().is_some());
        for wrong in ["twk_secret", "Bearer x", "Basic twk_secret", ""] {
            assert!(door.header(&headers(&[("authorization", wrong)])).is_err(), "{wrong}");
        }
        assert!(door.origin(&headers(&[])).is_ok());
        assert!(door.origin(&headers(&[("origin", "https://app.example")])).is_ok());
        for wrong in ["https://app.example.evil", "http://app.example", "null", "https://app.example/"] {
            assert!(door.origin(&headers(&[("origin", wrong)])).is_err(), "{wrong}");
        }
        assert!(door.origin(&headers(&[("origin", "https://app.example"), ("origin", "https://evil.example")])).is_err());
    }
}
