//! Which workspaces are on this device. A small file with addresses and ids; nothing in it is secret.
use serde::{Deserialize, Serialize};
use std::{fs, io::Write, path::{Path, PathBuf}};
use twodb_contract::{Error, Id, Result, UserId, WorkspaceId};

const DAY: i64 = 24 * 3600 * 1000;
/// After so many days without the server, the copy is deleted.
const LONGEST: i64 = 30;
const WARN_FROM: i64 = 20;
/// The file need not be written at every sync.
const NOTE_EVERY: i64 = 10 * 60 * 1000;

pub type HomeId = Id<Home>;

/// One workspace of one user on this device.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Home {
    pub id: HomeId,
    /// E.g. `https://twodb.example.com`.
    pub server: String,
    pub user: UserId,
    pub workspace: WorkspaceId,
    /// The server's time when it last answered.
    pub(crate) server_time: i64,
    /// The time of this device at that moment.
    pub(crate) own_time: i64,
    /// It is being deleted. If the app stops in between, it goes on at the next start.
    #[serde(default)]
    pub(crate) removing: Option<Removal>,
    #[serde(default)]
    pub(crate) unsent: Unsent,
    /// Somebody signs in again, or did and the reply was lost. The server may have ended the key for that
    /// reason, so then it does not mean that the access was taken away. Each try has its own id.
    #[serde(default)]
    pub(crate) renewing: Option<Id<()>>,
}

/// What the server does not have yet.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Unsent {
    /// Also true if it cannot be found out, e.g. because the keychain is locked.
    pub edits: bool,
    pub files: u32,
}
impl Unsent {
    pub fn any(&self) -> bool {
        self.edits || self.files > 0
    }
}

/// Why the copy of a workspace was deleted from this device.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Removal {
    SignedOut,
    /// The server has taken the key away, e.g. because the user is no longer a member.
    AccessRemoved,
    /// 30 days without the server.
    AwayTooLong,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Removed {
    pub home: Home,
    pub why: Removal,
    /// What is lost with it. Tell the user.
    pub unsent: Unsent,
}

impl Home {
    pub(crate) fn new(server: &str, user: UserId, workspace: WorkspaceId, now: i64) -> Home {
        let id = Id::derived("twodb.home", &format!("{server}\n{user}\n{workspace}"));
        Home { id, server: server.into(), user, workspace, server_time: now, own_time: now, removing: None, unsent: Unsent::default(), renewing: None }
    }
    /// How long the server did not answer. Both clocks have to agree, so that a clock that is wrong, or was
    /// put right, does not delete anything.
    fn away(&self, now: i64) -> i64 {
        (now - self.server_time).min(now - self.own_time).max(0)
    }
    pub(crate) fn is_away_too_long(&self, now: i64) -> bool {
        self.away(now) >= LONGEST * DAY
    }
    /// From day 20 on: how many days are left.
    pub(crate) fn days_left(&self, now: i64) -> Option<u32> {
        let away = self.away(now) / DAY;
        (away >= WARN_FROM).then(|| (LONGEST - away).max(0) as u32)
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub(crate) struct Homes {
    homes: Vec<Home>,
    /// To stay the same device after signing in again.
    #[serde(default)]
    devices: Vec<Known>,
    /// Those the user was not told about yet.
    #[serde(default)]
    removed: Vec<Removed>,
    #[serde(skip)]
    file: PathBuf,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Known {
    server: String,
    user: UserId,
    device: Id<()>,
}

fn fail(e: impl std::fmt::Display) -> Error {
    Error::internal(format!("the list of workspaces: {e}"))
}

impl Homes {
    pub fn open(file: PathBuf) -> Result<Homes> {
        let homes = match fs::read(&file) {
            Ok(text) => serde_json::from_slice(&text).map_err(fail)?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Homes::default(),
            Err(e) => return Err(fail(e)),
        };
        Ok(Homes { file, ..homes })
    }
    /// The old file stays until the new one is complete.
    fn save(&self) -> Result<()> {
        let new = self.file.with_extension("new");
        let write = || {
            let mut f = private(fs::File::options().write(true).create(true).truncate(true)).open(&new)?;
            f.write_all(&serde_json::to_vec_pretty(self)?)?;
            f.sync_all()?;
            fs::rename(&new, &self.file)?;
            save_folder(self.file.parent().unwrap_or(Path::new(".")))
        };
        write().map_err(fail)
    }
    /// If it cannot be saved, nothing changes.
    fn change(&mut self, f: impl FnOnce(&mut Homes)) -> Result<()> {
        let mut new = self.clone();
        f(&mut new);
        new.save()?;
        *self = new;
        Ok(())
    }

    pub fn all(&self) -> &[Home] {
        &self.homes
    }
    pub fn get(&self, id: HomeId) -> Option<&Home> {
        self.homes.iter().find(|h| h.id == id && h.removing.is_none())
    }
    pub fn device(&self, server: &str) -> Option<Id<()>> {
        self.devices.iter().rev().find(|d| d.server == server).map(|d| d.device)
    }
    pub fn add(&mut self, home: Home, device: Option<Id<()>>) -> Result<()> {
        self.change(|h| {
            if let Some(device) = device {
                h.devices.retain(|d| d.server != home.server || d.user != home.user);
                h.devices.push(Known { server: home.server.clone(), user: home.user, device });
            }
            h.homes.retain(|x| x.id != home.id);
            h.homes.push(home);
        })
    }
    pub fn start_removing(&mut self, id: HomeId, why: Removal, unsent: Unsent) -> Result<()> {
        self.change(|h| h.homes.iter_mut().filter(|h| h.id == id).for_each(|h| (h.removing, h.unsent) = (Some(why), unsent)))
    }
    /// `complete`: nothing is left. Otherwise it goes on at the next start, but the user is told only once.
    pub fn end_removing(&mut self, id: HomeId, complete: bool) -> Result<()> {
        self.change(|h| {
            let Some(i) = h.homes.iter().position(|h| h.id == id) else { return };
            let why = h.homes[i].removing.replace(Removal::SignedOut);
            if let Some(why) = why.filter(|w| *w != Removal::SignedOut) {
                let home = Home { removing: None, ..h.homes[i].clone() };
                h.removed.push(Removed { unsent: home.unsent, home, why });
            }
            if complete {
                h.homes.remove(i);
            }
        })
    }
    pub fn take_removed(&mut self) -> Option<Removed> {
        let first = self.removed.first().cloned()?;
        self.removed.remove(0);
        if let Err(e) = self.save() {
            tracing::warn!(detail = e.detail, "the user may be told again that a workspace was deleted");
        }
        Some(first)
    }
    /// Before signing in again. All of this server, as nobody knows yet who it will be. Gives back those that
    /// were not waiting for an earlier try.
    pub fn start_renewing(&mut self, server: &str) -> Result<Vec<HomeId>> {
        let new = self.homes.iter().filter(|h| h.server == server && h.renewing.is_none()).map(|h| h.id).collect();
        if self.homes.iter().any(|h| h.server == server) {
            let this = Some(Id::new());
            self.change(|h| h.homes.iter_mut().filter(|h| h.server == server).for_each(|h| h.renewing = this))?;
        }
        Ok(new)
    }
    /// The keys that are here now are the right ones.
    pub fn end_renewing(&mut self, mine: impl Fn(&Home) -> bool) -> Result<()> {
        let mine = |h: &Home| h.renewing.is_some() && mine(h);
        if !self.homes.iter().any(mine) {
            return Ok(());
        }
        self.change(|h| h.homes.iter_mut().filter(|h| mine(h)).for_each(|h| h.renewing = None))
    }
    /// The server has answered.
    pub fn heard(&mut self, id: HomeId, server_time: i64, own_time: i64) -> Result<()> {
        match self.homes.iter().find(|h| h.id == id) {
            Some(h) if (own_time - h.own_time).abs() >= NOTE_EVERY || (server_time - h.server_time).abs() >= NOTE_EVERY => {
                self.change(|h| h.homes.iter_mut().filter(|h| h.id == id).for_each(|h| (h.server_time, h.own_time) = (server_time, own_time)))
            }
            _ => Ok(()),
        }
    }
}

/// So that a new name in it is still there after the battery ran out.
pub(crate) fn save_folder(path: &Path) -> std::io::Result<()> {
    if cfg!(unix) { fs::File::open(path)?.sync_all() } else { Ok(()) }
}
/// Other users of the computer cannot read it.
pub(crate) fn private(o: &mut fs::OpenOptions) -> &mut fs::OpenOptions {
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(o, 0o600);
    o
}
pub(crate) fn private_folder(path: &Path) -> std::io::Result<()> {
    let mut b = fs::DirBuilder::new();
    b.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut b, 0o700);
    b.create(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn both_clocks_must_say_that_it_was_long_ago() {
        let at = |server_time, own_time| Home { server_time: server_time * DAY, own_time: own_time * DAY, ..Home::new("s", Id::new(), Id::new(), 0) };
        let now = 1000 * DAY;
        assert!(at(970, 970).is_away_too_long(now) && !at(971, 971).is_away_too_long(now));
        // A clock that always goes 40 days ahead, and one that was 40 days behind and was put right.
        assert!(!at(960, 1000).is_away_too_long(now) && !at(1000, 960).is_away_too_long(now));
        assert!(!at(2000, 2000).is_away_too_long(now)); // back in 1970 after the battery was empty
        assert_eq!([981, 980, 971, 970].map(|d| at(d, d).days_left(now)), [None, Some(10), Some(1), Some(0)]);
    }
}
