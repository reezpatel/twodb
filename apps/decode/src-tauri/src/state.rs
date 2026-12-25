//! What stays while the app runs.
use crate::{lines::Lines, secrets};
use decode_client::{Client, Decode, EditorAddress, Secrets, Settings, settings};
use serde::Serialize;
use serde_json::json;
use std::{collections::HashMap, sync::{Arc, Mutex}};
use tauri::{AppHandle, Emitter, Manager, Runtime, async_runtime::spawn};
use twodb_client::HomeId;
use twodb_contract::{Error, Result};

const LINK: &str = "twodb-decode://signed-in";

pub struct App {
    pub client: Client,
    pub lines: Lines,
    /// One for each worker, by home and worker.
    pub editors: tokio::sync::Mutex<HashMap<(Option<HomeId>, Option<String>), EditorAddress>>,
    secrets: Arc<dyn Secrets>,
    open: Mutex<HashMap<HomeId, Decode>>,
    /// Only the last try to sign in counts.
    pub signing_in: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
    links: tokio::sync::mpsc::UnboundedSender<String>,
}
/// How the sync goes, for the screen.
#[derive(Clone, Serialize, PartialEq)]
pub struct Sync {
    home: HomeId,
    offline: bool,
    /// The user has to sign in again.
    signed_out: bool,
    problem: Option<String>,
    days_left: Option<u32>,
    first: bool,
}
pub fn sync_of(home: HomeId, s: &twodb_client::State) -> Sync {
    let code = s.problem.as_ref().map(|p| p.code.as_ref());
    Sync {
        home, offline: code == Some("server.unreachable"), signed_out: code == Some("key.missing"), days_left: s.days_left, first: s.last_sync.is_none(),
        problem: s.problem.as_ref().filter(|p| !["server.unreachable", "key.missing"].contains(&&*p.code)).map(|p| p.message.to_string()),
    }
}

impl App {
    pub async fn open<R: Runtime>(app: &AppHandle<R>) -> Result<App> {
        let folder = app.path().app_local_data_dir().map_err(Error::internal)?;
        let secrets = secrets::of_this_system(app, &folder)?;
        let client = Client::open(settings(Settings::new(folder.join("data"), secrets.clone(), LINK))).await?;
        let (links, mut come) = tokio::sync::mpsc::unbounded_channel::<String>();
        spawn({
            let (app, client) = (app.clone(), client.clone());
            async move {
                while let Some(link) = come.recv().await {
                    let done = client.finish_sign_in(&link).await.map(|s| s.open.or(s.homes.first().copied()));
                    signed_in(&app, done);
                }
            }
        });
        spawn({
            let (app, client) = (app.clone(), client.clone());
            async move {
                loop {
                    let gone = client.next_removed().await;
                    app.state::<App>().forget(gone.home.id);
                    let _ = app.emit("removed", json!({ "home": gone.home.id, "why": gone.why }));
                }
            }
        });
        Ok(App { client, lines: Lines::default(), editors: Default::default(), secrets, open: Mutex::default(), signing_in: Mutex::default(), links })
    }
    /// The browser has opened this.
    pub fn link(&self, link: &str) {
        let _ = self.links.send(link.into());
    }
    pub fn in_front(&self, yes: bool) {
        self.client.set_in_front(yes);
    }

    /// Opens it if necessary, and tells the screens of its changes from then on.
    pub async fn home<R: Runtime>(&self, app: &AppHandle<R>, id: HomeId) -> Result<Decode> {
        if let Some(d) = lock(&self.open).get(&id) {
            return Ok(d.clone());
        }
        let d = Decode::new(self.client.workspace(id).await?, self.secrets.clone());
        let mut open = lock(&self.open);
        // Two may have come at once.
        if let Some(d) = open.get(&id) {
            return Ok(d.clone());
        }
        let mut changes = d.changes()?;
        let handle = app.clone();
        spawn(async move {
            while let Some(areas) = changes.next().await {
                let _ = handle.emit("changed", json!({ "home": id, "areas": areas }));
            }
        });
        let mut states = d.workspace().watch_state();
        let handle = app.clone();
        spawn(async move {
            let mut last = None;
            while states.changed().await.is_ok() {
                let now = sync_of(id, &states.borrow_and_update());
                if last.as_ref() != Some(&now) {
                    let _ = handle.emit("sync", now.clone());
                    last = Some(now);
                }
            }
        });
        open.insert(id, d.clone());
        Ok(d)
    }
    pub fn forget(&self, id: HomeId) {
        if let Some(d) = lock(&self.open).remove(&id) {
            let _ = d.forget_keys();
        }
        // Whatever is being opened for it at this moment has no key any more.
        if let Ok(mut all) = self.editors.try_lock() {
            all.retain(|(home, _), _| *home != Some(id));
        }
    }
}
/// Tells the screens how a sign-in has ended.
pub fn signed_in<R: Runtime>(app: &AppHandle<R>, done: Result<Option<HomeId>>) {
    let _ = match done {
        Ok(home) => app.emit("signed-in", json!({ "home": home })),
        Err(e) => app.emit("signed-in", json!({ "error": e })),
    };
    #[cfg(desktop)]
    crate::desktop::show(app);
}
pub fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}
