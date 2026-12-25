//! Who may come in. The only place that knows how: other ways of signing in belong here.
use axum::http::{HeaderMap, header};
use std::{
    fs::{self, OpenOptions},
    io::{self, Write},
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::Path,
};
use subtle::ConstantTimeEq;
use twodb_contract::{Error, Result};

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
        let device = device.map(|d| d.trim().chars().filter(|c| !c.is_control()).take(100).collect()).filter(|d: &String| !d.is_empty());
        Ok(Caller { device })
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
