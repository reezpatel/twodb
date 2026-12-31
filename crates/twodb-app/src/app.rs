//! What stays while the app runs, and everything the screens can ask for. It knows no window.
use crate::{Kind, Plugin, files, network};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        Arc, Mutex, MutexGuard,
        atomic::{AtomicBool, Ordering::SeqCst},
    },
    time::Duration,
};
use tokio::{
    sync::{Mutex as AsyncMutex, mpsc},
    task::JoinHandle,
};
use twodb_client::{Client, HomeId, RefusedEdit, Removal, Rows, Secrets, Settings, State, Unsent, Workspace};
use twodb_contract::{Error, FileId, Result, SpaceId, UserId, WorkspaceId};

/// Between two looks whether the code was allowed.
const LOOK: Duration = Duration::from_secs(2);
/// The app goes on in the menu bar, and tells what is new.
const BEHIND: Duration = Duration::from_secs(60);
/// Between two events that say what has changed.
const PAUSE: Duration = Duration::from_millis(300);
const MINUTE: i64 = 60_000;
/// The parts of a workspace that every app shows.
const WORKSPACE: (&str, &[&str]) = ("workspace", &["kernel__workspace", "kernel__member", "kernel__space"]);

/// What the app needs from the system around it. The window has it; tests have their own.
pub trait System: Send + std::marker::Sync + 'static {
    fn tell(&self, e: Event);
    fn notify(&self, title: &str, text: &str);
    /// The number at the icon.
    fn badge(&self, count: u32);
}

/// What the screens hear.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "is", rename_all = "snake_case")]
pub enum Event {
    /// Something in these parts has changed, here or on another device.
    Changed {
        home: HomeId,
        areas: Vec<&'static str>,
    },
    Sync(Sync),
    /// Something waits to be taken, see [`App::take_news`].
    News,
    /// An entry of the menu of the app.
    Menu {
        id: String,
    },
    /// Save what is only on the page, then answer with the command `quit`.
    Quit,
}
/// What the user must learn, also if the page is not there yet when it happens.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "is", rename_all = "snake_case")]
pub enum News {
    /// How signing in has ended.
    SignedIn { home: Option<HomeId>, error: Option<Error> },
    /// A workspace is no longer on this device.
    Removed { home: HomeId, server: String, why: Removal, unsent: Unsent },
    /// Another program has opened this with the app.
    Link { link: String },
}
/// How the sync goes.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Sync {
    pub home: HomeId,
    pub offline: bool,
    /// The user has to sign in again. Until then nothing is sent or received.
    pub signed_out: bool,
    pub problem: Option<String>,
    /// So many days until the copy is deleted, if the server stays away.
    pub days_left: Option<u32>,
    /// The first download is not complete.
    pub first: bool,
    /// While much is being downloaded: how many rows are here.
    pub rows: Option<u64>,
    /// To the minute.
    pub last: Option<i64>,
    pub unsent: bool,
    pub refused: u32,
    pub files_waiting: u32,
    pub files_no_space: u32,
    pub files_failed: u32,
    /// Something cannot be synced now: `server_outdated`, `app_outdated`, `different` or `paused`.
    pub blocked: Option<&'static str>,
    pub started_again: bool,
}
impl Sync {
    pub fn of(home: HomeId, s: &State) -> Sync {
        let code = s.problem.as_ref().map(|p| &*p.code);
        let known = ["server.unreachable", "key.missing"];
        // What the user can do something about comes first.
        let blocked = ["app_outdated", "server_outdated", "different", "paused"].into_iter().find(|w| s.waiting.iter().any(|t| t.1 == *w));
        Sync {
            home,
            offline: code == Some(known[0]),
            signed_out: code == Some(known[1]),
            problem: s.problem.as_ref().filter(|p| !known.contains(&&*p.code)).map(|p| p.message.to_string()),
            days_left: s.days_left,
            first: s.last_sync.is_none(),
            rows: s.download.map(|d| d.rows),
            last: s.last_sync.map(|t| t - t % MINUTE),
            unsent: s.unsent,
            refused: s.refused,
            files_waiting: s.files_waiting,
            files_no_space: s.files_no_space,
            files_failed: s.files_failed,
            blocked,
            started_again: s.started_again,
        }
    }
}
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct HomeInfo {
    pub id: HomeId,
    pub server: String,
    /// Empty until the first sync.
    pub workspace: String,
    pub user: String,
    /// It cannot be opened now, e.g. because the keychain is locked. The others still work.
    pub problem: Option<Error>,
}
pub struct Device {
    /// For the list of devices, e.g. `Asha's MacBook`.
    pub name: String,
    /// Everything the app writes is in it, except what the user saves.
    pub folder: PathBuf,
    /// Where files are saved for the user.
    pub downloads: PathBuf,
    pub secrets: Arc<dyn Secrets>,
}

/// Clones are the same one.
#[derive(Clone)]
pub struct App(Arc<Inner>);
struct Inner {
    kind: Kind,
    client: Client,
    device: Device,
    system: Arc<dyn System>,
    open: Mutex<HashMap<HomeId, Opened>>,
    opening: AsyncMutex<()>,
    /// Only the last try to sign in counts.
    pairing: Mutex<Option<JoinHandle<()>>>,
    sign_ins: mpsc::UnboundedSender<String>,
    news: Mutex<Vec<News>>,
    in_front: AtomicBool,
    badges: Mutex<HashMap<HomeId, u32>>,
    /// What was saved for the user, so that the page can show no other files.
    saved: Mutex<Vec<PathBuf>>,
}
struct Opened {
    plugin: Arc<dyn Plugin>,
    tasks: Vec<JoinHandle<()>>,
}
impl Drop for Opened {
    fn drop(&mut self) {
        self.tasks.iter().for_each(JoinHandle::abort);
    }
}

pub(crate) fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}
pub(crate) async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tokio::task::spawn_blocking(f).await.unwrap_or_else(|e| Err(Error::internal(e)))
}
fn starts_with(text: &str, start: &str) -> bool {
    text.get(..start.len()).is_some_and(|t| t.eq_ignore_ascii_case(start))
}
/// The page can open nothing else. Links in mails and events are written by strangers.
pub fn is_web_or_mail(address: &str) -> bool {
    ["https://", "http://", "mailto:"].iter().any(|s| starts_with(address, s)) && !address.contains(char::is_control)
}

impl App {
    /// Opens all workspaces on this device in the background. Needs a Tokio runtime.
    pub async fn open(kind: Kind, device: Device, system: Arc<dyn System>) -> Result<App> {
        let mut s = Settings::new(device.folder.join("data"), device.secrets.clone(), kind.link);
        s.timing.waits.behind = Some(BEHIND);
        let client = Client::open((kind.settings)(s)).await?;
        let (sign_ins, links) = mpsc::unbounded_channel();
        let app = App(Arc::new(Inner {
            kind,
            client,
            device,
            system,
            open: Mutex::default(),
            opening: AsyncMutex::default(),
            pairing: Mutex::default(),
            sign_ins,
            news: Mutex::default(),
            in_front: AtomicBool::new(true),
            badges: Mutex::default(),
            saved: Mutex::default(),
        }));
        tokio::spawn(network::watch(app.0.client.clone()));
        tokio::spawn(app.clone().finish_sign_ins(links));
        tokio::spawn(app.clone().tell_removed());
        // Notifications come from all of them, also from those that are not on the screen.
        tokio::spawn({
            let app = app.clone();
            async move {
                app.homes().await;
            }
        });
        Ok(app)
    }
    pub fn close(&self) {
        self.0.client.close();
        lock(&self.0.open).clear();
    }
    pub fn client(&self) -> &Client {
        &self.0.client
    }
    pub fn kind(&self) -> &Kind {
        &self.0.kind
    }

    // ---- what the system says ----

    pub fn set_in_front(&self, yes: bool) {
        self.0.in_front.store(yes, SeqCst);
        self.0.client.set_in_front(yes);
    }
    /// The system has opened the app with this: the browser after signing in, or another program.
    pub fn link(&self, link: &str) {
        let sign_in = self.0.kind.link.split('?').next().unwrap_or_default();
        let callback = link.split('?').next().unwrap_or_default();
        if callback.eq_ignore_ascii_case(sign_in) {
            let _ = self.0.sign_ins.send(link.into());
        } else if self.0.kind.links.iter().any(|s| starts_with(link, s)) {
            self.news(News::Link { link: link.into() });
        } else {
            // Other links owned by this app are actions for its page, not sign-in callbacks.
            let scheme = format!("{}://", self.0.kind.link.split("://").next().unwrap_or_default());
            if starts_with(link, &scheme) {
                self.news(News::Link { link: link.into() });
            }
        }
    }
    fn news(&self, n: News) {
        lock(&self.0.news).push(n);
        self.0.system.tell(Event::News);
    }
    /// Each only once, the oldest first.
    pub fn take_news(&self) -> Vec<News> {
        std::mem::take(&mut *lock(&self.0.news))
    }

    // ---- signing in and out ----

    fn name(&self) -> String {
        format!("{} on {}", self.0.kind.name, self.0.device.name)
    }
    /// The address to open in the browser. [`News::SignedIn`] tells how it ended.
    pub async fn sign_in(&self, server: &str) -> Result<String> {
        self.stop_signing_in();
        self.0.client.start_sign_in(server, &self.name()).await
    }
    /// Without a browser on this device: the code to enter where the user is signed in.
    pub async fn sign_in_with_code(&self, server: &str) -> Result<String> {
        self.stop_signing_in();
        let p = self.0.client.start_pairing(server, &self.name()).await?;
        let (code, app) = (p.code.clone(), self.clone());
        let task = tokio::spawn(async move {
            loop {
                tokio::time::sleep(LOOK).await;
                match app.0.client.finish_pairing(&p).await {
                    Ok(None) => {}
                    // The network may be away for a moment.
                    Err(e) if e.code.starts_with("server.") => {}
                    done => return app.signed_in(done),
                }
            }
        });
        if let Some(old) = lock(&self.0.pairing).replace(task) {
            old.abort();
        }
        Ok(code)
    }
    /// A code that is on the screen no longer counts here.
    pub fn stop_signing_in(&self) {
        if let Some(old) = lock(&self.0.pairing).take() {
            old.abort();
        }
    }
    fn signed_in(&self, done: Result<Option<HomeId>>) {
        let (home, error) = match done {
            Ok(home) => (home, None),
            Err(e) => {
                tracing::warn!(detail = e.detail, "signing in: {e}");
                (None, Some(e))
            }
        };
        self.news(News::SignedIn { home, error });
    }
    async fn finish_sign_ins(self, mut links: mpsc::UnboundedReceiver<String>) {
        while let Some(link) = links.recv().await {
            self.signed_in(self.0.client.finish_sign_in(&link).await.map(|s| s.open.or(s.homes.first().copied())));
            self.homes().await;
        }
    }
    /// `workspace.unsent` with [`Unsent`] in `data` if something would be lost: ask the user, then `lose_unsent`.
    pub async fn sign_out(&self, home: HomeId, lose_unsent: bool) -> Result<()> {
        let server = self.0.client.homes().into_iter().find(|h| h.id == home).map(|h| h.server).unwrap_or_default();
        self.0.client.sign_out(home, lose_unsent).await?;
        self.forget(home);
        // `next_removed` only tells what the user did not do.
        self.news(News::Removed { home, server, why: Removal::SignedOut, unsent: Unsent::default() });
        Ok(())
    }
    async fn tell_removed(self) {
        loop {
            let gone = self.0.client.next_removed().await;
            self.forget(gone.home.id);
            self.news(News::Removed { home: gone.home.id, server: gone.home.server, why: gone.why, unsent: gone.unsent });
        }
    }
    fn forget(&self, home: HomeId) {
        lock(&self.0.open).remove(&home);
        self.set_badge(home, 0);
    }

    // ---- workspaces ----

    pub async fn homes(&self) -> Vec<HomeInfo> {
        let mut all = vec![];
        for h in self.0.client.homes() {
            let user = h.user;
            let names = async {
                let w = self.plugin(h.id).await?.workspace().clone();
                blocking(move || {
                    w.read(|r| {
                        let mine = r.members()?.into_iter().find(|m| m.user == user).map(|m| m.name);
                        Ok((r.workspace()?.map(|w| w.0).unwrap_or_default(), mine.unwrap_or_default()))
                    })
                })
                .await
            };
            let (workspace, user, problem) = match names.await {
                Ok((w, u)) => (w, u, None),
                Err(e) => {
                    tracing::warn!(detail = e.detail, "a workspace does not open: {e}");
                    (String::new(), String::new(), Some(e))
                }
            };
            all.push(HomeInfo { id: h.id, server: h.server, workspace, user, problem });
        }
        all
    }
    /// Opens it if necessary, and tells of its changes from then on.
    pub async fn plugin(&self, home: HomeId) -> Result<Arc<dyn Plugin>> {
        let there = || lock(&self.0.open).get(&home).map(|o| o.plugin.clone());
        if let Some(p) = there() {
            return Ok(p);
        }
        // Two may come at once.
        let _one = self.0.opening.lock().await;
        if let Some(p) = there() {
            return Ok(p);
        }
        let w = self.0.client.workspace(home).await?;
        let areas: Vec<_> = self.0.kind.areas.iter().copied().chain([WORKSPACE]).collect();
        let tables: Vec<_> = areas.iter().flat_map(|a| a.1).copied().collect();
        let (mut changes, mut states) = (w.watch(&tables)?, w.watch_state());
        let plugin = (self.0.kind.open)(w);
        let (system, system2) = (self.0.system.clone(), self.0.system.clone());
        let changes = async move {
            while let Some(t) = changes.next().await {
                let areas = areas.iter().filter(|a| a.1.iter().any(|x| t.contains(*x))).map(|a| a.0).collect();
                system.tell(Event::Changed { home, areas });
                // While much arrives, the screens would only read again and again. What comes meanwhile is collected.
                tokio::time::sleep(PAUSE).await;
            }
        };
        let states = async move {
            let mut last = None;
            loop {
                let now = Sync::of(home, &states.borrow_and_update());
                if last.as_ref() != Some(&now) {
                    system2.tell(Event::Sync(now.clone()));
                    last = Some(now);
                }
                if states.changed().await.is_err() {
                    return;
                }
            }
        };
        let out = Outside { home, app: self.clone() };
        let tasks = vec![tokio::spawn(changes), tokio::spawn(states), tokio::spawn(plugin.clone().run(out))];
        lock(&self.0.open).insert(home, Opened { plugin: plugin.clone(), tasks });
        Ok(plugin)
    }
    pub async fn workspace(&self, home: HomeId) -> Result<Workspace> {
        Ok(self.plugin(home).await?.workspace().clone())
    }
    pub async fn sync_state(&self, home: HomeId) -> Result<Sync> {
        Ok(Sync::of(home, &self.workspace(home).await?.state()))
    }
    pub async fn sync_now(&self, home: HomeId) -> Result<()> {
        self.workspace(home).await?.sync_now().await.map_err(needs_network)
    }
    /// Edits the server did not accept. They are undone already.
    pub async fn refused(&self, home: HomeId) -> Result<Vec<RefusedEdit>> {
        let w = self.workspace(home).await?;
        blocking(move || w.refused()).await
    }
    /// This one and all before it.
    pub async fn dismiss_refused(&self, home: HomeId, id: i64) -> Result<()> {
        let w = self.workspace(home).await?;
        blocking(move || w.dismiss_refused(id)).await
    }
    /// Tries all files again that could not be sent.
    pub async fn send_files_again(&self, home: HomeId) -> Result<()> {
        let w = self.workspace(home).await?;
        blocking(move || {
            for u in w.uploads()? {
                if u.error.is_some() {
                    w.retry_upload(u.file)?;
                }
            }
            Ok(())
        })
        .await
    }

    // ---- methods ----

    /// Methods of the plugin, and the few of the server that screens need.
    pub async fn call(&self, home: HomeId, method: &str, params: Value, spaces: &[SpaceId]) -> Result<Value> {
        let own = method.strip_prefix(self.0.kind.plugin).is_some_and(|m| m.starts_with('.'));
        if own {
            return self.plugin(home).await?.call(method, params, spaces).await.map_err(needs_network);
        }
        match method {
            "kernel.file.download_link" => files::Here::asked(params).map(|h| json!(h.link())),
            "kernel.file.upload_link" => files::New::asked(params).map(|n| json!({ "url": n.link(), "headers": [] })),
            // `write_file` has done everything.
            "kernel.file.finish" => Ok(Value::Null),
            "kernel.me" => self.read(home, me).await,
            "kernel.members" => self.read(home, |r, _| Ok(json!(r.members()?))).await,
            "kernel.spaces" => {
                self.read(home, |r, _| Ok(r.spaces()?.into_iter().map(|(id, name)| json!({ "id": id, "name": name })).collect())).await
            }
            _ => Err(Error::new("method.not_here", "This app cannot do that.")),
        }
    }
    /// Reads what the server itself keeps in the copy.
    async fn read(&self, home: HomeId, f: impl FnOnce(&Rows, WorkspaceId) -> Result<Value> + Send + 'static) -> Result<Value> {
        let w = self.workspace(home).await?;
        // Before the first sync there is nothing here, and that would look like an empty workspace.
        if w.state().last_sync.is_none() {
            w.sync_now().await.map_err(needs_network)?;
        }
        blocking(move || w.read(|r| f(r, w.home().workspace))).await
    }

    // ---- files ----

    /// A plugin method that receives bytes directly, for atomic row-and-file mutations.
    pub async fn call_file(&self, home: HomeId, method: &str, params: Value, bytes: Vec<u8>) -> Result<Value> {
        let own = method.strip_prefix(self.0.kind.plugin).is_some_and(|m| m.starts_with('.'));
        if !own {
            return Err(Error::new("method.not_here", "Only this app's methods can accept a file."));
        }
        self.plugin(home).await?.call_file(method, params, bytes).await.map_err(needs_network)
    }

    fn check_table(&self, table: &str) -> Result<()> {
        let own = table.strip_prefix(self.0.kind.plugin).is_some_and(|t| t.starts_with("__"));
        if own { Ok(()) } else { Err(Error::new("not_found", "There is no such file.")) }
    }
    async fn open_file(&self, home: HomeId, link: &str) -> Result<(files::Here, twodb_client::OpenFile)> {
        let h = files::Here::read(link)?;
        self.check_table(&h.table)?;
        let w = self.workspace(home).await?;
        let file = w.open_file(&h.at(), h.file, h.image.unwrap_or_default()).await.map_err(needs_network)?;
        Ok((h, file))
    }
    /// The bytes behind a link that a method gave.
    pub async fn read_file(&self, home: HomeId, link: &str) -> Result<Vec<u8>> {
        let (_, f) = self.open_file(home, link).await?;
        blocking(move || files::bytes(f)).await
    }
    /// Bytes of a fresh, signed asset link, bounded so a remote file cannot exhaust app memory.
    pub async fn read_asset(&self, home: HomeId, url: &str) -> Result<Vec<u8>> {
        let w = self.workspace(home).await?;
        let (bytes, _) = w.asset_bytes(url, 200 << 20).await.map_err(needs_network)?;
        Ok(bytes)
    }
    /// Copies the file for the user, and gives the name it has there.
    pub async fn save_file(&self, home: HomeId, link: &str) -> Result<String> {
        let (h, f) = self.open_file(home, link).await?;
        self.save_open_file(f, &h.name).await
    }
    /// Saves a short-lived link returned by a plugin, such as a generated CSV or XLSX export.
    ///
    /// Row attachments always use `here:` and stay in the encrypted local cache. Only a fresh
    /// presigned HTTPS link returned by the current workspace may take the remote-download path.
    pub async fn save_linked_file(&self, home: HomeId, link: &str) -> Result<String> {
        self.save_linked_file_named(home, link, None).await
    }
    /// Saves a plugin download, optionally with the display name already authorized by its method.
    pub async fn save_linked_file_named(&self, home: HomeId, link: &str, name: Option<&str>) -> Result<String> {
        if link.starts_with("twodrive-native:") || link.starts_with("/api/b/twodrive/") {
            return Err(Error::new("file.native_unavailable", "This TwoDrive transfer must be redeemed by its native app."));
        }
        if link.starts_with("here:") {
            return self.save_file(home, link).await;
        }
        if !["https://", "http://localhost", "http://127.0.0.1", "http://[::1]"].iter().any(|prefix| starts_with(link, prefix)) {
            return Err(Error::new("address.invalid", "Only a local file or a secure server download can be saved."));
        }
        let url = reqwest::Url::parse(link).map_err(|_| Error::new("address.invalid", "This is not a valid download link."))?;
        if url.username() != "" || url.password().is_some() {
            return Err(Error::new("address.invalid", "This download link is not valid."));
        }
        let name = name.map(str::to_owned).unwrap_or_else(|| {
            url.query_pairs()
                .find(|(key, _)| key.eq_ignore_ascii_case("response-content-disposition"))
                .map(|(_, value)| {
                    value
                        .split("filename*=UTF-8''")
                        .nth(1)
                        .and_then(|encoded| percent_encoding::percent_decode_str(encoded).decode_utf8().ok().map(|name| name.into_owned()))
                        .unwrap_or_else(|| "twodb-download".into())
                })
                .unwrap_or_else(|| "twodb-download".into())
        });
        let w = self.workspace(home).await?;
        let (bytes, _) = w.asset_bytes(link, 200 << 20).await.map_err(needs_network)?;
        self.save_open_file(std::io::Cursor::new(bytes), &name).await
    }
    /// Saves bytes produced by a screen; no path or download URL crosses the page boundary.
    pub async fn save_data(&self, _home: HomeId, name: &str, bytes: Vec<u8>) -> Result<String> {
        self.save_open_file(std::io::Cursor::new(bytes), name).await
    }
    pub async fn save_open_file(&self, file: impl std::io::Read + Send + 'static, name: &str) -> Result<String> {
        let folder = self.0.device.downloads.clone();
        let name = name.to_owned();
        let path = blocking(move || files::save(file, &folder, &name)).await?;
        let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
        lock(&self.0.saved).push(path);
        Ok(name)
    }
    /// Where a file is that was saved since the start of the app.
    pub fn saved_file(&self, name: &str) -> Option<PathBuf> {
        lock(&self.0.saved).iter().rev().find(|p| p.file_name().is_some_and(|n| n == name)).cloned()
    }
    /// A file for a row that a method has made, with a link of `kernel.file.upload_link`. It is here at once, and is sent when
    /// there is a network.
    pub async fn write_file(&self, home: HomeId, link: &str, bytes: Vec<u8>) -> Result<()> {
        let n = files::New::read(link)?;
        self.check_table(&n.table)?;
        if n.size != bytes.len() as u64 {
            return Err(Error::new("file.wrong_size", "The file did not arrive completely."));
        }
        let w = self.workspace(home).await?;
        let find = async || {
            let (w, at) = (w.clone(), n.at());
            blocking(move || w.screen_row(&at)).await
        };
        let row = match find().await? {
            Some(r) => Some(r),
            // The server has made it.
            None => {
                w.sync_now().await.map_err(needs_network)?;
                find().await?
            }
        };
        let column = row
            .as_ref()
            .and_then(|r| files::column_of(r, n.file))
            .ok_or_else(|| Error::new("not_found", "What this file belongs to is gone."))?;
        blocking(move || w.screen_add_file_as(n.edit()?, &column, n.file, &bytes[..], &n.kind).map(drop)).await
    }

    // ---- notifications ----

    fn set_badge(&self, home: HomeId, count: u32) {
        let mut all = lock(&self.0.badges);
        let before: u32 = all.values().sum();
        if count == 0 {
            all.remove(&home)
        } else {
            all.insert(home, count)
        };
        let now = all.values().sum();
        if now != before {
            self.0.system.badge(now);
        }
    }
}

fn me(r: &Rows, workspace: WorkspaceId) -> Result<Value> {
    let user: UserId = r.user();
    let mine = r.members()?.into_iter().find(|m| m.user == user);
    // Who is a super admin is not on the device. Settings of the server are changed on its website.
    Ok(json!({
        "user": user, "name": mine.as_ref().map(|m| &*m.name).unwrap_or_default(), "super_admin": false, "workspace": workspace,
        "workspace_name": r.workspace()?.map(|w| w.0).unwrap_or_default(), "is_owner": mine.is_some_and(|m| m.is_owner),
    }))
}
/// Most things work without the server, so say that this one does not.
fn needs_network(e: Error) -> Error {
    if e.code == "server.unreachable" {
        Error { message: "This needs the server, which cannot be reached at the moment.".into(), ..e }
    } else {
        e
    }
}

/// For a plugin while it runs in the background: notifications, and the number at the icon.
#[derive(Clone)]
pub struct Outside {
    home: HomeId,
    app: App,
}
impl Outside {
    /// Only while the app is not in front; otherwise the screens show it.
    pub fn notify(&self, title: &str, text: &str) {
        if !self.app.0.in_front.load(SeqCst) {
            self.app.0.system.notify(title, text);
        }
    }
    /// How many things of this workspace wait for the user.
    pub fn badge(&self, count: u32) {
        self.app.set_badge(self.home, count);
    }
}

/// So that a file of the page can be found again.
pub(crate) type File = FileId;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_pages_and_mail_are_opened() {
        for yes in ["https://example.com", "HTTP://example.com/x", "mailto:asha@example.com"] {
            assert!(is_web_or_mail(yes), "{yes}");
        }
        for no in [
            "",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "ssh://x",
            "x-apple.systempreferences:",
            " https://a",
            "https:/a",
            "mailt",
            "https://a\nfile:///b",
            "ä",
            "twodb-engage://signed-in",
        ] {
            assert!(!is_web_or_mail(no), "{no}");
        }
    }
    #[test]
    fn the_state_for_the_screen() {
        let home = HomeId::new();
        let of = |s: State| Sync::of(home, &s);
        let with = |code: &'static str| of(State { problem: Some(Error::new(code, "Why")), ..State::default() });
        let s = with("server.unreachable");
        assert_eq!((s.offline, s.signed_out, s.problem, s.first), (true, false, None, true));
        let s = with("key.missing");
        assert_eq!((s.offline, s.signed_out, s.problem), (false, true, None));
        let s = with("server.failed");
        assert_eq!((s.offline, s.signed_out, s.problem.as_deref()), (false, false, Some("Why")));
        let s = of(State {
            last_sync: Some(5 * MINUTE + 17),
            waiting: vec![("a".into(), "paused"), ("b".into(), "app_outdated")],
            ..State::default()
        });
        assert_eq!((s.last, s.first, s.blocked), (Some(5 * MINUTE), false, Some("app_outdated")));
    }
    #[test]
    fn errors_say_that_the_network_is_needed() {
        assert!(needs_network(Error::new("server.unreachable", "x")).message.contains("needs the server"));
        assert_eq!(needs_network(Error::new("other", "x")).message, "x");
    }
}
