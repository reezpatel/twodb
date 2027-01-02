//! Signing in, and all workspaces on this device.
use crate::{
    Search, Workspace, blocking,
    database::Database,
    homes::{Home, HomeId, Homes, Removal, Removed, Unsent, private_folder},
    lock, random, same,
    secrets::Secrets,
    server::{FAILED, Http, UNREACHABLE, WRONG_CERTIFICATE, clean_address, failed},
    sync::Waits,
    tables::{Contract, Tables},
    workspace::{Inner, Leaving, closed, database_key_name, key_name, unhex},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use db_sync::{Clock, system_clock};
use serde::{Deserialize, Serialize};
use serde_json::{Value as Json, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs::{File, TryLockError},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering::SeqCst},
    },
    time::{Duration, Instant},
};
use tokio::{
    sync::{Mutex as AsyncMutex, Notify, OwnedMutexGuard},
    time::timeout,
};
use twodb_contract::{ContractInfo, Error, Id, Only, Result, SearchInfo, Synced, UserId, WorkspaceId};

/// The server forgets an unfinished sign-in after 10 minutes, and ends a session after the same time.
const VALID: Duration = Duration::from_secs(10 * 60);
const SIGNING_IN: &str = "twodb.signing_in";
/// Nobody wants to wait longer for signing out.
const SIGN_OUT_LIMIT: Duration = Duration::from_secs(10);
/// The app waits for this at the start, but only after 30 days.
const ASK_LIMIT: Duration = Duration::from_secs(10);

pub struct Settings {
    /// Only for this app, and not in a backup of the device. Everything the client writes is in it.
    pub folder: PathBuf,
    pub secrets: Arc<dyn Secrets>,
    /// Where the browser goes after signing in, e.g. `twodb://signed-in`. The server must know it (`TWODB_APPS`).
    pub app_link: String,
    /// How many bytes of files the server has as well may stay on the device, for each workspace. Normally 500 MB.
    pub keep_files: u64,
    pub timing: Timing,
    contracts: Vec<Contract>,
    searches: Vec<SearchInfo>,
    migrations: Vec<(&'static str, Vec<&'static str>)>,
    retired: Vec<&'static str>,
    shared: Vec<(&'static str, &'static str)>,
    for_admins: HashSet<&'static str>,
}
/// Others only for tests.
#[derive(Clone)]
pub struct Timing {
    pub waits: Waits,
    pub clock: Clock,
}
impl Settings {
    pub fn new(folder: impl Into<PathBuf>, secrets: Arc<dyn Secrets>, app_link: impl Into<String>) -> Settings {
        let timing = Timing { waits: Waits::default(), clock: system_clock() };
        Settings {
            folder: folder.into(),
            secrets,
            app_link: app_link.into(),
            keep_files: 500_000_000,
            timing,
            contracts: vec![],
            searches: vec![],
            migrations: vec![],
            retired: vec![],
            shared: vec![],
            for_admins: HashSet::new(),
        }
    }
    /// Adds the tables of a plugin: `.contract::<engage_api::Contract>()`. Never leave one out later.
    pub fn contract<C: ContractInfo>(mut self) -> Settings {
        self.contracts.push((C::VERSION, C::TABLES));
        self.for_admins.extend(C::METHODS.iter().filter(|m| m.only == Some(Only::SuperAdmin)).map(|m| m.name));
        self
    }
    /// Declares a stored sync table deliberately removed by this plugin's migration.
    pub fn retired_table(mut self, name: &'static str) -> Settings {
        self.retired.push(name);
        self
    }
    /// Deliberately widens a synced table from its exact owner-only kind to the whole workspace.
    /// Existing rows stay, pending edits are kept, and the next sync downloads every visible row.
    pub fn share_table(mut self, name: &'static str, old: &'static str) -> Settings {
        self.shared.push((name, old));
        self
    }
    /// Once-only SQL for a plugin's existing encrypted database, in the same order as on the server.
    pub fn migration(mut self, plugin: &'static str, sql: &'static str) -> Settings {
        if let Some((_, steps)) = self.migrations.iter_mut().find(|(name, _)| *name == plugin) {
            steps.push(sql);
        } else {
            self.migrations.push((plugin, vec![sql]));
        }
        self
    }
    /// Makes a table searchable with `query().search("words")`. The first start after this was added or changed takes
    /// longer.
    pub fn search<R: Synced>(mut self, s: Search<R>) -> Settings {
        self.searches.push(s.info);
        self
    }
}

/// All workspaces on this device. Clones are the same one. It needs a Tokio runtime.
#[derive(Clone)]
pub struct Client(Arc<Shared>);

pub(crate) struct Shared {
    pub folder: PathBuf,
    pub secrets: Arc<dyn Secrets>,
    pub tables: Tables,
    pub migrations: Vec<(&'static str, Vec<&'static str>)>,
    pub http: Http,
    pub timing: Timing,
    pub keep_files: u64,
    pub for_admins: HashSet<&'static str>,
    pub in_front: AtomicBool,
    /// Held while keys are added or removed.
    pub signing_in: Arc<AsyncMutex<()>>,
    app_link: String,
    homes: Mutex<Homes>,
    open: Mutex<HashMap<HomeId, Workspace>>,
    /// Each with its end.
    sessions: Mutex<HashMap<(String, UserId), (String, Instant)>>,
    was_removed: Notify,
    only_one: Mutex<Option<File>>,
}

/// Who has signed in.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SignedIn {
    pub user: UserId,
    pub name: String,
    pub super_admin: bool,
    /// The workspaces the user has picked.
    pub homes: Vec<HomeId>,
    /// The one to show first.
    pub open: Option<HomeId>,
}

/// Show `code` to the user, who types it into an app that is signed in.
pub struct Pairing {
    pub code: String,
    /// In milliseconds since 1970.
    pub expires: i64,
    server: String,
    secret: String,
    /// The server gives the key only once.
    got: AsyncMutex<Option<Paired>>,
}
#[derive(Clone, Deserialize)]
struct Paired {
    device: Option<Id<()>>,
    workspace: WorkspaceId,
    key: String,
}

/// Kept in the keychain, as the system may end the app while the browser is in front.
#[derive(Serialize, Deserialize)]
struct Unfinished {
    server: String,
    verifier: String,
    state: String,
    began: i64,
}
#[derive(Deserialize)]
struct Token {
    user: TokenUser,
    device: Option<Id<()>>,
    keys: Vec<TokenKey>,
    open: Option<WorkspaceId>,
    session: String,
}
#[derive(Deserialize)]
struct TokenUser {
    id: UserId,
    name: String,
    super_admin: bool,
}
#[derive(Deserialize)]
struct TokenKey {
    workspace: WorkspaceId,
    key: String,
}

fn start_again() -> Error {
    Error::new("sign_in.ended", "This took too long, or was started elsewhere. Please sign in again.")
}

impl Client {
    /// Opens the workspaces that are on this device, and starts to sync them. Those the server did not see for
    /// 30 days are deleted first if it still cannot be reached, see [`next_removed`](Self::next_removed).
    pub async fn open(s: Settings) -> Result<Client> {
        let http = Http::new()?;
        let shared = blocking(move || {
            let disk = |e: std::io::Error| Error::internal(format!("{}: {e}", s.folder.display()));
            private_folder(&s.folder).map_err(disk)?;
            let only_one = File::create(s.folder.join("lock")).map_err(disk)?;
            match only_one.try_lock() {
                Err(TryLockError::WouldBlock) => return Err(Error::new("app.already_running", "This app is already running.")),
                Err(TryLockError::Error(e)) if e.kind() != std::io::ErrorKind::Unsupported => return Err(disk(e)),
                _ => {}
            }
            Ok(Shared {
                homes: Mutex::new(Homes::open(s.folder.join("homes.json"))?),
                folder: s.folder,
                secrets: s.secrets,
                tables: Tables::new(s.contracts, s.searches, s.retired, s.shared)?,
                migrations: s.migrations,
                http,
                timing: s.timing,
                keep_files: s.keep_files,
                for_admins: s.for_admins,
                in_front: AtomicBool::new(true),
                signing_in: Arc::default(),
                app_link: s.app_link,
                open: Mutex::default(),
                sessions: Mutex::default(),
                was_removed: Notify::new(),
                only_one: Mutex::new(Some(only_one)),
            })
        })
        .await?;
        let client = Client(Arc::new(shared));
        let all = lock(&client.0.homes).all().to_vec();
        for h in all {
            let why = match h.removing {
                None if h.is_away_too_long(client.0.now()) => client.0.ask_before_removing(&h).await,
                why => why,
            };
            if let Some(why) = why {
                let one = client.0.signing_in.clone().lock_owned().await;
                if let Err(e) = client.0.remove(h.id, why, one).await {
                    tracing::error!(home = %h.id, detail = e.detail, "a workspace is not deleted completely; this goes on at the next start");
                }
            } else if let Err(e) = client.workspace(h.id).await {
                // The others still work, and asking for this one tries it again.
                tracing::error!(home = %h.id, code = %e.code, detail = e.detail, "a workspace cannot be opened: {e}");
            }
        }
        Ok(client)
    }
    /// Stops everything. What is running can be interrupted anywhere; nothing is lost.
    pub fn close(&self) {
        let (open, only_one) = {
            let mut open = lock(&self.0.open);
            (std::mem::take(&mut *open), lock(&self.0.only_one).take())
        };
        open.values().for_each(|w| w.0.close());
        if let Some(f) = only_one {
            // Not only closed: a program that is just being started has a copy of it for a moment.
            let _ = f.unlock();
        }
    }

    /// The workspaces on this device. Their names are in the table `kernel__workspace` of each.
    pub fn homes(&self) -> Vec<Home> {
        lock(&self.0.homes).all().iter().filter(|h| h.removing.is_none()).cloned().collect()
    }
    /// `database.other_app`: the data is from a newer version of the app. Other errors can pass, e.g. when the
    /// keychain is locked.
    pub async fn workspace(&self, id: HomeId) -> Result<Workspace> {
        let me = self.0.clone();
        // The lock is held all the time, so that a file is never opened twice.
        let (w, new) = blocking(move || {
            let mut open = lock(&me.open);
            if lock(&me.only_one).is_none() {
                return Err(closed());
            }
            if let Some(w) = open.get(&id) {
                return Ok((w.clone(), false));
            }
            let home = lock(&me.homes).get(id).cloned().ok_or_else(closed)?;
            let w = Workspace(Inner::open(me.clone(), home)?);
            open.insert(id, w.clone());
            Ok((w, true))
        })
        .await?;
        if new {
            w.start();
        }
        Ok(w)
    }
    /// Waits until a workspace is deleted from this device because the server took the access away, or was not
    /// seen for 30 days. Tell the user, also that something unsent is lost. It is remembered over a restart
    /// until this has given it back.
    pub async fn next_removed(&self) -> Removed {
        loop {
            let told = self.0.was_removed.notified();
            // It writes a small file. Doing that elsewhere could lose it if nobody waits any more.
            if let Some(r) = lock(&self.0.homes).take_removed() {
                return r;
            }
            told.await;
        }
    }

    // ---- what the system says ----

    /// While the app is in front, it looks for something new every few seconds. At the start it is.
    pub fn set_in_front(&self, yes: bool) {
        let before = self.0.in_front.swap(yes, SeqCst);
        for w in self.all_open() {
            if yes && !before { w.0.signals.now() } else { w.0.signals.wake.notify_one() }
        }
    }
    /// There is a network again, or another one: everything is tried at once.
    pub fn network_changed(&self) {
        for w in self.all_open() {
            w.0.uploading.try_all();
            w.0.signals.network.notify_waiters();
            w.0.signals.now();
            w.0.signals.upload.notify_one();
        }
    }
    fn all_open(&self) -> Vec<Workspace> {
        lock(&self.0.open).values().cloned().collect()
    }

    // ---- signing in ----

    /// Gives back the address to open in the browser of the system. `server` is what the user typed, `name` is
    /// how the device is called in the list of devices.
    pub async fn start_sign_in(&self, server: &str, name: &str) -> Result<String> {
        let server = clean_address(server)?;
        let secret = || random::<32>().map(|b| URL_SAFE_NO_PAD.encode(b));
        let (verifier, state) = (secret()?, secret()?);
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(&verifier));
        let mut url = reqwest::Url::parse(&format!("{server}/sign-in")).map_err(Error::internal)?;
        url.query_pairs_mut()
            .append_pair("app", &self.0.app_link)
            .append_pair("challenge", &challenge)
            .append_pair("state", &state)
            .append_pair("name", name);
        if let Some(device) = lock(&self.0.homes).device(&server) {
            url.query_pairs_mut().append_pair("device", &device.to_string());
        }
        let text = serde_json::to_string(&Unfinished { server, verifier, state, began: self.0.now() }).map_err(Error::internal)?;
        let secrets = self.0.secrets.clone();
        blocking(move || secrets.set(SIGNING_IN, &text)).await?;
        Ok(url.into())
    }
    /// `link` is the address with which the browser has opened the app. `sign_in.ended` if it does not belong
    /// to the last [`start_sign_in`](Self::start_sign_in).
    pub async fn finish_sign_in(&self, link: &str) -> Result<SignedIn> {
        let mut one = self.0.signing_in.clone().lock_owned().await;
        let url = reqwest::Url::parse(link).map_err(|_| start_again())?;
        let part = |name: &str| url.query_pairs().find(|p| p.0 == name).map(|p| p.1.into_owned());
        let (code, state) = part("code").zip(part("state")).ok_or_else(start_again)?;
        let secrets = self.0.secrets.clone();
        let text = blocking(move || secrets.get(SIGNING_IN)).await?.ok_or_else(start_again)?;
        let u: Unfinished = serde_json::from_str(&text).map_err(|_| start_again())?;
        // Anybody can open such a link. One that is not ours must not stop the real one.
        let ours = link.split('?').next() == self.0.app_link.split('?').next() && same(&u.state, &state);
        if !ours || (self.0.now() - u.began).abs() > VALID.as_millis() as i64 {
            return Err(start_again());
        }
        // The server ends the old keys of this device now. Until the new ones are saved, that must not look as if
        // the access was taken away.
        let (me, server) = (self.0.clone(), u.server.clone());
        let marked = blocking(move || lock(&me.homes).start_renewing(&server)).await?;
        let t: Token = match self.0.http.auth(&u.server, "token", json!({ "code": code, "verifier": u.verifier })).await {
            Ok(t) => t,
            Err(e) => {
                // Only a clear no means that nothing has changed.
                if ![UNREACHABLE, WRONG_CERTIFICATE, FAILED, "internal", "timeout"].contains(&&*e.code) {
                    self.renewed(marked, None).await?;
                }
                return Err(e);
            }
        };
        let secrets = self.0.secrets.clone();
        blocking(move || secrets.delete(SIGNING_IN)).await?;
        lock(&self.0.sessions).insert((u.server.clone(), t.user.id), (t.session, Instant::now() + VALID));
        let mut done = SignedIn { user: t.user.id, name: t.user.name, super_admin: t.user.super_admin, homes: vec![], open: None };
        // The others are saved also if one fails: their old keys do not work any more.
        let mut problem = None;
        for k in t.keys {
            match self.add(&u.server, t.user.id, k.workspace, k.key, t.device, one).await {
                Ok((id, guard)) => {
                    one = guard;
                    if Some(k.workspace) == t.open {
                        done.open = Some(id);
                    }
                    done.homes.push(id);
                }
                Err(e) => {
                    problem = problem.or(Some(e));
                    one = self.0.signing_in.clone().lock_owned().await;
                }
            }
        }
        if let Some(e) = problem {
            return Err(e);
        }
        self.renewed(marked, Some((u.server, t.user.id))).await?;
        drop(one);
        Ok(done)
    }
    /// `who` has signed in. Another user whose sign-in was lost earlier still has to do it again.
    async fn renewed(&self, marked: Vec<HomeId>, who: Option<(String, UserId)>) -> Result<()> {
        let me = self.0.clone();
        blocking(move || {
            lock(&me.homes).end_renewing(|h| marked.contains(&h.id) || who.as_ref().is_some_and(|w| w.0 == h.server && w.1 == h.user))
        })
        .await
    }

    /// Without a browser. Then call [`finish_pairing`](Self::finish_pairing) every few seconds.
    pub async fn start_pairing(&self, server: &str, name: &str) -> Result<Pairing> {
        self.start_limited_pairing(server, name, Json::Null).await
    }
    /// For a program that others could take the key from. `limits` as in `twodb_identity::Limits`:
    /// `{"calls": ["shop"], "reads": ["shop"], "changes": ["shop__item"]}`.
    pub async fn start_limited_pairing(&self, server: &str, name: &str, limits: Json) -> Result<Pairing> {
        #[derive(Deserialize)]
        struct New {
            code: String,
            secret: String,
            expires: i64,
        }
        let server = clean_address(server)?;
        let new: New = self.0.http.auth(&server, "pair", json!({ "name": name, "limits": limits })).await?;
        Ok(Pairing { code: new.code, expires: new.expires, server, secret: new.secret, got: AsyncMutex::default() })
    }
    /// `None` until somebody has allowed it. `pairing.invalid` when it is too late.
    pub async fn finish_pairing(&self, p: &Pairing) -> Result<Option<HomeId>> {
        let mut got = p.got.lock().await;
        if got.is_none() {
            *got = self.0.http.auth(&p.server, "pair/key", json!({ "secret": p.secret })).await?;
        }
        let Some(k) = got.clone() else { return Ok(None) };
        let me = self.0.http.call(&p.server, Some(&k.key), "kernel.me", Json::Null, &[], None).await?;
        let user = serde_json::from_value(me["user"].clone()).map_err(failed)?;
        let one = self.0.signing_in.clone().lock_owned().await;
        self.add(&p.server, user, k.workspace, k.key, k.device, one).await.map(|a| Some(a.0))
    }

    async fn add(
        &self,
        server: &str,
        user: UserId,
        workspace: WorkspaceId,
        key: String,
        device: Option<Id<()>>,
        mut one: SigningIn,
    ) -> Result<(HomeId, SigningIn)> {
        let home = Home::new(server, user, workspace, self.0.now());
        let id = home.id;
        // One that was not deleted completely would be deleted at the next start.
        let half = lock(&self.0.homes).all().iter().find(|h| h.id == id).and_then(|h| h.removing);
        if let Some(why) = half {
            one = self.0.remove(id, why, one).await?;
        }
        let (me, new) = (self.0.clone(), key.clone());
        let old = blocking(move || {
            let old = me.secrets.get(&key_name(id))?;
            me.secrets.set(&key_name(id), &new)?;
            lock(&me.homes).add(home, device)?;
            Ok(old)
        })
        .await?;
        let open = lock(&self.0.open).get(&id).cloned();
        match open {
            Some(w) => w.set_key(key.clone()),
            None => drop(self.workspace(id).await?),
        }
        if let Some(old) = old.filter(|o| *o != key) {
            // Usually the server has ended it already.
            let (me, server) = (self.0.clone(), server.to_string());
            tokio::spawn(async move { me.http.call(&server, Some(&old), "kernel.sign_out", Json::Null, &[], None).await });
        }
        Ok((id, one))
    }

    /// Deletes a workspace from this device. If something was not sent, this gives `workspace.unsent` with
    /// [`Unsent`] in `data`, and does nothing: ask the user, and then set `lose_unsent`. False if the server
    /// could not be told; the key is gone from here, but stays in the list of devices.
    pub async fn sign_out(&self, id: HomeId, lose_unsent: bool) -> Result<bool> {
        let one = self.0.signing_in.clone().lock_owned().await;
        let home = lock(&self.0.homes).get(id).cloned().ok_or_else(closed)?;
        // From here on, no edit can be added that would get lost without a word.
        let open = lock(&self.0.open).get(&id).cloned();
        let _leaving = open.as_ref().map(|w| Leaving::new(&w.0));
        if !lose_unsent {
            let me = self.0.clone();
            let unsent = blocking(move || Ok(me.unsent(id))).await?;
            if unsent.any() {
                return Err(Error {
                    data: Some(json!(unsent)),
                    ..Error::new("workspace.unsent", "Some changes were not sent yet. They would be lost.")
                });
            }
        }
        let secrets = self.0.secrets.clone();
        let key = blocking(move || secrets.get(&key_name(id))).await?;
        let told = match key {
            Some(key) => {
                match timeout(SIGN_OUT_LIMIT, self.0.http.call(&home.server, Some(&key), "kernel.sign_out", Json::Null, &[], None)).await {
                    Ok(Ok(_)) => true,
                    Ok(Err(e)) => ["key.revoked", "key.invalid", "key.expired"].contains(&&*e.code),
                    Err(_) => false,
                }
            }
            None => true,
        };
        self.0.remove(id, Removal::SignedOut, one).await?;
        Ok(told)
    }
}

/// A download that is just ending may still write into it, so once more if it does not work.
fn remove_folder(folder: &Path) -> Result<()> {
    for last in [false, false, true] {
        match std::fs::remove_dir_all(folder) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => break,
            Err(e) if last => return Err(Error::internal(format!("{}: {e}", folder.display()))),
            Err(_) => std::thread::sleep(Duration::from_millis(50)),
            Ok(()) => break,
        }
    }
    Ok(())
}

/// Whoever has it may add and remove keys.
type SigningIn = OwnedMutexGuard<()>;

impl Shared {
    pub fn now(&self) -> i64 {
        (self.timing.clock)()
    }
    pub fn session(&self, server: &str, user: UserId) -> Result<String> {
        let mut all = lock(&self.sessions);
        all.retain(|_, s| s.1 > Instant::now());
        all.get(&(server.to_string(), user)).map(|s| s.0.clone()).ok_or_else(|| Error::new("session.ended", "Please sign in again."))
    }
    /// The server has answered. Without its time, ours has to do. `lost` is what
    /// [`lost_renewal`](Self::lost_renewal) said before the request.
    pub fn heard(&self, id: HomeId, server_time: Option<i64>, lost: Option<Id<()>>) {
        let now = self.now();
        let mut homes = lock(&self.homes);
        let saved = homes.heard(id, server_time.unwrap_or(now), now);
        // The key still works, so signing in again has not reached the server.
        let saved = saved.and_then(|_| if lost.is_some() { homes.end_renewing(|h| h.id == id && h.renewing == lost) } else { Ok(()) });
        if let Err(e) = saved {
            tracing::warn!(detail = e.detail, "the time of the last sync was not saved");
        }
    }
    /// Somebody wanted to sign in again, and nobody knows how it ended.
    pub fn lost_renewal(&self, id: HomeId) -> Option<Id<()>> {
        let _calm = self.signing_in.try_lock().ok()?;
        lock(&self.homes).get(id)?.renewing
    }
    pub fn is_renewing(&self, id: HomeId) -> bool {
        lock(&self.homes).get(id).is_some_and(|h| h.renewing.is_some())
    }
    /// Also of a workspace that is not open. Takes a moment.
    fn unsent(&self, id: HomeId) -> Unsent {
        let open = lock(&self.open).get(&id).cloned();
        let found = match open {
            Some(w) => w.0.with_db(|db| db.unsent()).ok(),
            None => {
                let folder = self.folder.join(id.to_string());
                if !Database::exists(&folder) {
                    return Unsent::default();
                }
                let key = self.secrets.get(&database_key_name(id)).ok().flatten().and_then(|k| unhex(&k));
                let db = key.and_then(|key| {
                    let migrations: Vec<(&str, &[&str])> = self.migrations.iter().map(|(name, steps)| (*name, steps.as_slice())).collect();
                    Database::open(&folder, &key, &self.tables, &migrations, self.timing.clock.clone()).ok()
                });
                db.and_then(|db| db.0.unsent().ok())
            }
        };
        found.unwrap_or(Unsent { edits: true, files: 0 })
    }
    pub fn is_away_too_long(&self, id: HomeId) -> bool {
        lock(&self.homes).get(id).is_some_and(|h| h.is_away_too_long(self.now()))
    }
    /// The clock may just be wrong, so the server has the last word. None: it still knows this device.
    async fn ask_before_removing(&self, h: &Home) -> Option<Removal> {
        let key = match self.secrets.get(&key_name(h.id)) {
            Ok(Some(key)) => key,
            Ok(None) => return Some(Removal::AwayTooLong),
            // The keychain is locked, so nobody can read the copy now. The next sync or start decides.
            Err(_) => return None,
        };
        match timeout(ASK_LIMIT, self.http.call(&h.server, Some(&key), "kernel.me", Json::Null, &[], None)).await {
            Ok(Ok(_)) => {
                self.heard(h.id, None, None);
                None
            }
            Ok(Err(e)) if e.code == "key.revoked" && h.renewing.is_none() => Some(Removal::AccessRemoved),
            _ => Some(Removal::AwayTooLong),
        }
    }
    pub fn days_left(&self, id: HomeId) -> Option<u32> {
        lock(&self.homes).get(id).and_then(|h| h.days_left(self.now()))
    }

    /// Deletes the copy: database, files and both keys. If something goes wrong, it goes on at the next start.
    /// It runs to the end even if nobody waits for it any more, and until then nobody can sign in.
    pub async fn remove(self: &Arc<Self>, id: HomeId, why: Removal, one: SigningIn) -> Result<SigningIn> {
        let me = self.clone();
        blocking(move || {
            let Some(home) = lock(&me.homes).all().iter().find(|h| h.id == id).cloned() else { return Ok(one) };
            let unsent = match home.removing {
                Some(_) => home.unsent, // from the first try
                None if why == Removal::SignedOut => Unsent::default(),
                None => me.unsent(id),
            };
            lock(&me.homes).start_removing(id, why, unsent)?;
            if let Some(w) = lock(&me.open).remove(&id) {
                w.0.close();
            }
            // First the key: without it, the rest cannot be read any more.
            let keys = [database_key_name(id), key_name(id)].map(|name| me.secrets.delete(&name));
            let files = remove_folder(&me.folder.join(id.to_string()));
            let done = files.and(keys.into_iter().collect::<Result<Vec<_>>>());
            let saved = lock(&me.homes).end_removing(id, done.is_ok());
            me.was_removed.notify_one();
            done.and(saved).map(|_| one)
        })
        .await
    }
}

#[cfg(test)]
impl Client {
    pub(crate) fn shared(&self) -> Arc<Shared> {
        self.0.clone()
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::MemorySecrets;

    async fn client(folder: &Path) -> Client {
        Client::open(Settings::new(folder, Arc::new(MemorySecrets::default()), "twodb://signed-in")).await.unwrap()
    }

    /// Whether a lost sign-in is over decides whether `key.revoked` deletes the copy.
    #[tokio::test]
    async fn only_the_same_sign_in_can_turn_out_not_to_have_happened() {
        let folder = tempfile::tempdir().unwrap();
        let c = client(folder.path()).await;
        let home = Home::new("https://a.b", Id::new(), Id::new(), c.0.now());
        let id = home.id;
        lock(&c.0.homes).add(home, None).unwrap();
        assert_eq!(c.0.lost_renewal(id), None);
        lock(&c.0.homes).start_renewing("https://a.b").unwrap();
        let first = c.0.lost_renewal(id);
        assert!(first.is_some());
        {
            let _one = c.0.signing_in.lock().await;
            assert_eq!(c.0.lost_renewal(id), None, "it is going on now, so an answer to the old key proves nothing");
            assert!(c.0.is_renewing(id));
        }
        // A sync began, then came a second try, and only now the answer to that sync.
        lock(&c.0.homes).start_renewing("https://a.b").unwrap();
        c.0.heard(id, None, first);
        assert!(c.0.is_renewing(id));
        c.0.heard(id, None, None);
        assert!(c.0.is_renewing(id));
        c.0.heard(id, None, c.0.lost_renewal(id));
        assert!(!c.0.is_renewing(id));
    }

    /// While another program starts, it has copies of all open files.
    #[tokio::test]
    async fn closing_lets_the_next_one_in() {
        let folder = tempfile::tempdir().unwrap();
        let c = client(folder.path()).await;
        let _copy = lock(&c.0.only_one).as_ref().unwrap().try_clone().unwrap();
        c.close();
        client(folder.path()).await;
    }

    #[tokio::test]
    async fn a_session_ends() {
        let folder = tempfile::tempdir().unwrap();
        let c = client(folder.path()).await;
        let (user, now) = (Id::new(), Instant::now());
        let add = |until| lock(&c.0.sessions).insert(("s".into(), user), ("secret".into(), until));
        add(now + VALID);
        assert_eq!(c.0.session("s", user).as_deref(), Ok("secret"));
        assert_eq!(c.0.session("other", user).unwrap_err().code, "session.ended");
        add(now);
        assert_eq!(c.0.session("s", user).unwrap_err().code, "session.ended");
        assert!(lock(&c.0.sessions).is_empty(), "it is not kept either");
    }
}
