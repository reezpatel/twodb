//! API keys and device keys. Each belongs to one user in one workspace.
use crate::{
    Account, Identity,
    db::{MINUTE, all, audit, id, one, run},
    invites::by_member,
    people::{active, clean_name},
    secret,
};
use rusqlite::params;
use std::time::Duration;
use twodb_contract::{ApiKeyId, Error, Id, Result, UserId, WorkspaceId};

/// Writing it down for every call would be slow.
const USED_EVERY: i64 = 5 * MINUTE;

pub type DeviceId = Id<Device>;

/// What a key may do at most, for a program that others could take it from. It then does not count as a person, so
/// methods with `interactive_only` refuse it, and it cannot change who has access.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Limits {
    /// Plugins whose methods and addresses it can call, or single methods, e.g. `example.create`.
    #[serde(default)]
    pub calls: Vec<String>,
    /// Plugins whose synced tables it can read.
    #[serde(default)]
    pub reads: Vec<String>,
    /// Full names of those of these tables that it can change by a sync, e.g. `example__item`.
    #[serde(default)]
    pub changes: Vec<String>,
}
impl Limits {
    pub fn can_call(&self, method: &str) -> bool {
        let plugin = method.split('.').next().unwrap_or_default();
        self.calls.iter().any(|c| c == method || c == plugin)
    }
    fn check(&self) -> Result<()> {
        let all = || [&self.calls, &self.reads, &self.changes].into_iter().flatten();
        let fine = |n: &String| (1..=100).contains(&n.len()) && n.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b));
        if all().count() <= 50 && all().all(fine) { Ok(()) } else { Err(Error::new("key.wrong_limits", "These limits are not possible.")) }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyKind {
    /// For scripts.
    Api,
    /// An app on a device of the user.
    Device(DeviceId),
    /// The hub in a browser. There is no key.
    Browser,
}

/// Somebody with a valid key. Only [`Identity::check_key`] makes one.
#[derive(Debug, Clone)]
pub struct Access {
    key: ApiKeyId,
    kind: KeyKind,
    user: UserId,
    workspace: WorkspaceId,
    limits: Option<Limits>,
}
impl Access {
    pub(crate) fn in_browser(user: UserId, workspace: WorkspaceId) -> Self {
        Access { key: Id::new(), kind: KeyKind::Browser, user, workspace, limits: None }
    }
    pub fn key(&self) -> ApiKeyId {
        self.key
    }
    pub fn kind(&self) -> KeyKind {
        self.kind
    }
    pub fn user(&self) -> UserId {
        self.user
    }
    pub fn workspace(&self) -> WorkspaceId {
        self.workspace
    }
    pub fn limits(&self) -> Option<&Limits> {
        self.limits.as_ref()
    }
    /// Only for people; a script may not change who has access.
    pub fn person(&self) -> Result<UserId> {
        match self.kind {
            _ if self.limits.is_some() => Err(Error::new("interactive_only", "This key is limited and cannot do this.")),
            KeyKind::Device(_) | KeyKind::Browser => Ok(self.user),
            KeyKind::Api => Err(Error::new("interactive_only", "An API key cannot do this.")),
        }
    }
}

pub struct NewKey {
    pub id: ApiKeyId,
    /// None for an API key.
    pub device: Option<DeviceId>,
    pub workspace: WorkspaceId,
    /// `tdb_<id>_<secret>`. Shown once; only a hash of it is kept.
    pub key: String,
}
impl std::fmt::Debug for NewKey {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        write!(f, "NewKey({})", self.id)
    }
}

/// Times are in milliseconds since 1970.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeyInfo {
    pub id: ApiKeyId,
    pub name: String,
    pub created: i64,
    pub expires: Option<i64>,
    /// Correct to 5 minutes.
    pub used: Option<i64>,
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Device {
    pub id: DeviceId,
    pub name: String,
    pub used: Option<i64>,
    pub workspaces: Vec<WorkspaceId>,
}

pub(crate) struct Draft {
    pub user: UserId,
    pub workspace: WorkspaceId,
    pub device: Option<DeviceId>,
    pub name: String,
    pub expires: Option<i64>,
    pub limits: Option<Limits>,
}
pub(crate) fn insert(c: &rusqlite::Connection, now: i64, d: &Draft) -> Result<NewKey> {
    by_member(c, d.user, d.workspace)?;
    let (id, secret) = (ApiKeyId::new(), secret::long());
    let q = "INSERT INTO key(id, hash, user, workspace, device, name, created, expires, limits) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)";
    let device = d.device.map(|x| x.to_string());
    let limits = d.limits.as_ref().map(|l| l.check().and_then(|_| serde_json::to_string(l).map_err(Error::internal))).transpose()?;
    run(c, q, params![id.to_string(), secret::hash(&secret), d.user.to_string(), d.workspace.to_string(), device, d.name, now, d.expires, limits])?;
    audit(c, now, Some(d.user), "key.created", id)?;
    Ok(NewKey { id, device: d.device, workspace: d.workspace, key: format!("tdb_{id}_{secret}") })
}

impl Identity {
    /// Finds out who sends a key. `key.revoked` means that the access was taken away, and an app then
    /// deletes its copy of the data. No other error means that.
    pub async fn check_key(&self, key: &str) -> Result<Access> {
        let unknown = || Error::new("key.invalid", "This key is not valid.");
        let (key, secret) = key.strip_prefix("tdb_").and_then(|k| k.split_once('_')).ok_or_else(unknown)?;
        let (key, hash) = (key.parse::<ApiKeyId>().map_err(|_| unknown())?, secret::hash(secret));
        self.tx(move |c, now| {
            let q = "SELECT hash, user, workspace, device, expires, used, revoked, limits FROM key WHERE id = ?1";
            type Found = (Vec<u8>, UserId, WorkspaceId, Option<String>, Option<i64>, Option<i64>, Option<i64>, Option<String>);
            let read = |r: &rusqlite::Row| Ok((r.get(0)?, id(r, 1)?, id(r, 2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?));
            let found: Option<Found> = one(c, q, [key.to_string()], read)?;
            let (stored, user, workspace, device, expires, used, revoked, limits) = found.ok_or_else(unknown)?;
            // First, so that nobody learns anything from an id alone.
            if !secret::same(&stored, &hash) {
                return Err(unknown());
            }
            if revoked.is_some() {
                return Err(Error::new("key.revoked", "Access was removed."));
            }
            if expires.is_some_and(|e| e <= now) {
                return Err(Error::new("key.expired", "This key has ended."));
            }
            active(c, user)?;
            if used.is_none_or(|u| u + USED_EVERY <= now) {
                run(c, "UPDATE key SET used = ?2 WHERE id = ?1", (key.to_string(), now))?;
            }
            let kind = device.map(|d| d.parse().map(KeyKind::Device)).transpose().map_err(Error::internal)?.unwrap_or(KeyKind::Api);
            // If it cannot be read, the key must not become an unlimited one.
            let limits = limits.map(|l| serde_json::from_str(&l)).transpose().map_err(Error::internal)?;
            Ok(Access { key, kind, user, workspace, limits })
        })
        .await
    }

    /// For a script. It can do what the user can do in this workspace, except change who has access.
    pub async fn create_api_key(&self, by: &Access, name: &str, valid: Option<Duration>) -> Result<NewKey> {
        let (user, workspace, name) = (by.person()?, by.workspace, clean_name(name));
        self.tx(move |c, now| {
            let expires = valid.map(|v| now.saturating_add(v.as_millis().min(i64::MAX as u128) as i64));
            insert(c, now, &Draft { user, workspace, device: None, name, expires, limits: None })
        })
        .await
    }
    /// The user's own API keys for this workspace that still work.
    pub async fn api_keys(&self, by: &Access) -> Result<Vec<KeyInfo>> {
        let (user, workspace) = (by.person()?, by.workspace);
        self.tx(move |c, now| {
            by_member(c, user, workspace)?;
            let q = "SELECT id, name, created, expires, used FROM key WHERE user = ?1 AND workspace = ?2 AND device IS NULL AND revoked IS NULL
                     AND coalesce(expires > ?3, 1) ORDER BY id";
            let read = |r: &rusqlite::Row| Ok(KeyInfo { id: id(r, 0)?, name: r.get(1)?, created: r.get(2)?, expires: r.get(3)?, used: r.get(4)? });
            all(c, q, params![user.to_string(), workspace.to_string(), now], read)
        })
        .await
    }
    /// One of the user's own API keys for this workspace.
    pub async fn revoke_api_key(&self, by: &Access, key: ApiKeyId) -> Result<()> {
        let (user, workspace) = (by.person()?, by.workspace);
        self.tx(move |c, now| {
            by_member(c, user, workspace)?;
            let q = "UPDATE key SET revoked = ?4 WHERE id = ?1 AND user = ?2 AND workspace = ?3 AND device IS NULL AND revoked IS NULL";
            if run(c, q, params![key.to_string(), user.to_string(), workspace.to_string(), now])? == 0 {
                return Err(Error::new("key.not_found", "There is no such key of yours."));
            }
            audit(c, now, Some(user), "key.revoked", key)
        })
        .await
    }
    /// For signing out: the key ends itself.
    pub async fn sign_out(&self, access: &Access) -> Result<()> {
        if access.kind == KeyKind::Browser {
            return Err(Error::new("key.required", "A browser signs out in another way."));
        }
        let (key, user) = (access.key, access.user);
        self.tx(move |c, now| {
            run(c, "UPDATE key SET revoked = ?2 WHERE id = ?1 AND revoked IS NULL", (key.to_string(), now))?;
            audit(c, now, Some(user), "key.revoked", key)
        })
        .await
    }

    /// One key per workspace for a device. `device` is the one to add more workspaces to.
    pub async fn add_device(&self, account: &Account, device: Option<DeviceId>, name: &str, workspaces: &[WorkspaceId]) -> Result<Vec<NewKey>> {
        let (user, name, mut workspaces) = (account.user, clean_name(name), workspaces.to_vec());
        workspaces.sort();
        workspaces.dedup();
        self.tx(move |c, now| {
            if let Some(d) = device {
                let q = "SELECT 1 FROM key WHERE device = ?1 AND user = ?2 AND revoked IS NULL LIMIT 1";
                one(c, q, (d.to_string(), user.to_string()), |_| Ok(()))?.ok_or_else(no_device)?;
            }
            let device = Some(device.unwrap_or_else(Id::new));
            let mut keys = vec![];
            for workspace in workspaces {
                let old = "UPDATE key SET revoked = ?4 WHERE device = ?1 AND user = ?2 AND workspace = ?3 AND revoked IS NULL";
                run(c, old, params![device.map(|d| d.to_string()), user.to_string(), workspace.to_string(), now])?;
                keys.push(insert(c, now, &Draft { user, workspace, device, name: name.clone(), expires: None, limits: None })?);
            }
            Ok(keys)
        })
        .await
    }
    pub async fn devices(&self, account: &Account) -> Result<Vec<Device>> {
        let user = account.user;
        self.tx(move |c, _| {
            active(c, user)?;
            let q = "SELECT device, name, used, workspace FROM key WHERE user = ?1 AND device IS NOT NULL AND revoked IS NULL ORDER BY device, id";
            let mut devices: Vec<Device> = vec![];
            for (id, name, used, w) in all(c, q, [user.to_string()], |r| Ok((id(r, 0)?, r.get(1)?, r.get::<_, Option<i64>>(2)?, id(r, 3)?)))? {
                match devices.last_mut().filter(|d| d.id == id) {
                    Some(d) => {
                        d.used = d.used.max(used);
                        d.name = name;
                        d.workspaces.push(w);
                    }
                    None => devices.push(Device { id, name, used, workspaces: vec![w] }),
                }
            }
            Ok(devices)
        })
        .await
    }
    /// All keys of a device at once, e.g. because it was lost.
    pub async fn revoke_device(&self, account: &Account, device: DeviceId) -> Result<()> {
        let user = account.user;
        self.tx(move |c, now| {
            active(c, user)?;
            let q = "UPDATE key SET revoked = ?3 WHERE device = ?1 AND user = ?2 AND revoked IS NULL";
            if run(c, q, params![device.to_string(), user.to_string(), now])? == 0 {
                return Err(no_device());
            }
            audit(c, now, Some(user), "device.revoked", device)
        })
        .await
    }
}

fn no_device() -> Error {
    Error::new("device.not_found", "There is no such device of yours.")
}
