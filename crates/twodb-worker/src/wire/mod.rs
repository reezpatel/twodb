//! Connections of apps, and which method does what. Here the parts come together: sessions, folders and runs do not know each other.
mod apps;
mod around;
pub mod config;
mod dispatch;
mod door;
mod editor;
mod install;
mod methods;
mod notices;
mod remote;
mod rpc;
mod runs;
mod server;
mod together;

pub use door::key;
pub use remote::Remote;

use crate::{
    folder::{FolderSettings, Folders},
    hub::{self, Hub},
    sessions::{self, Sessions},
};
use around::Parts;
use axum::serve::ListenerExt;
use runs::Runs;
use together::Together;
use std::{
    collections::HashSet,
    io,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};
use tokio::{net::TcpListener, time::timeout};
use tokio_util::{sync::CancellationToken, task::TaskTracker};
use worker_api::*;

pub struct Settings {
    /// Only for this worker, and for one at a time.
    pub data: PathBuf,
    /// Shown in the apps. The name of the machine if there is none.
    pub name: Option<String>,
    /// See [`key`].
    pub key: String,
    /// Web pages that may connect, such as `https://app.twodb.io`.
    pub origins: Vec<String>,
    /// Only folders in here can be used.
    pub root: Option<PathBuf>,
    /// The program `twodb-holder`.
    pub holder: PathBuf,
    /// The program `decode-acp`.
    pub decode: PathBuf,
    /// The program `code-server`. Without it, one that is installed is used, and otherwise the worker gets one itself.
    pub editor: Option<String>,
    /// Its `commands` and `hide` count for everything. If `commands` is `false`, nothing starts a program.
    pub sessions: sessions::Settings,
    /// Where it will listen: agents on this machine ask there for the memory.
    pub address: std::net::SocketAddr,
    /// Where apps on other machines reach it.
    pub remote: Remote,
}

#[derive(Clone)]
pub struct Worker(Arc<Inner>);
struct Inner {
    id: String,
    name: String,
    commands: bool,
    root: Option<PathBuf>,
    sessions: Sessions,
    folders: Folders,
    runs: Runs,
    editor: editor::Editor,
    together: Arc<Together>,
    door: door::Door,
    apps: apps::Apps,
    limits: server::Limits,
    connections: TaskTracker,
    calls: TaskTracker,
    stop: CancellationToken,
}

impl Worker {
    pub async fn open(s: Settings) -> Result<Worker, String> {
        let commands = s.sessions.commands;
        let id = door::keep(&s.data.join("id"), &twodb_contract::Id::<()>::new().to_string()).map_err(|e| format!("The data folder cannot be used: {e}."))?;
        let hide = runs::hidden(&s.sessions.hide);
        let runs = Runs::new(s.data.join("holder"), s.holder, commands, hide.clone());
        let root = s.root.map(|r| r.canonicalize()).transpose().map_err(|e| format!("The folder in `root` cannot be used: {e}."))?;
        let folders = FolderSettings { data: s.data.join("folders"), commands, root: root.clone(), hide_env: hide.clone() };
        let folders = Folders::new(folders).map_err(|e| format!("The folders cannot be opened: {e}."))?;
        let name = s.name.unwrap_or_else(|| rustix::system::uname().nodename().to_string_lossy().split('.').next().unwrap_or_default().into());
        let hub = Hub::open(hub::Settings { data: s.data.join("hub"), name: name.clone(), commands, home: std::env::home_dir().filter(|_| commands) }).await.map_err(|e| format!("The copy of the hub cannot be opened: {e}."))?;
        let together = Arc::new(Together::new(hub, s.sessions, s.address)?);
        let around = Arc::new(Parts { runs: runs.clone(), folders: folders.clone(), outputs: s.data.join("outputs"), hide, together: together.clone() });
        let editor = editor::Editor::new(s.data.join("editor"), s.editor, s.decode.clone());
        let sessions = sessions::Start { data: s.data.join("sessions"), decode: s.decode, settings: together.settings(), around };
        let sessions = Sessions::open(sessions).await.map_err(|e| format!("The sessions cannot be opened: {e:?}."))?;
        runs.follow_all({
            let sessions = sessions.clone();
            move |session, running| sessions.set_jobs(session, running)
        })
        .await;
        let door = door::Door::new(s.key, s.origins);
        let apps = apps::Apps::open(s.data.join("apps.json")).map_err(|e| format!("The keys of apps cannot be read: {e}."))?;
        let cert = remote::certificate(&s.data)?;
        let w = Worker(Arc::new(Inner {
            id, name, commands, root, sessions, folders, runs, editor, together, door, apps, limits: Default::default(), connections: TaskTracker::new(), calls: TaskTracker::new(), stop: CancellationToken::new(),
        }));
        w.0.calls.spawn(together::follow(w.clone()));
        w.0.calls.spawn(notices::run(w.clone()));
        if commands {
            w.0.calls.spawn(dispatch::run(w.clone(), s.data.join("dispatch")));
        }
        if s.remote != Remote::Off {
            w.0.calls.spawn(remote::run(w.clone(), s.remote, cert));
        }
        Ok(w)
    }
    pub async fn change_settings(&self, s: sessions::Settings) {
        self.0.together.own(s);
        self.0.sessions.change_settings(self.0.together.settings()).await;
    }

    /// Until `end`. Then nobody is connected any more, and the sessions are closed. Terminals and jobs go on.
    pub async fn serve(&self, listener: TcpListener, end: impl Future<Output = ()>) -> io::Result<()> {
        let i = &self.0;
        let listener = listener.tap_io(|c| drop(c.set_nodelay(true)));
        let mut serving = tokio::spawn(axum::serve(listener, server::router(self.clone())).with_graceful_shutdown(i.stop.clone().cancelled_owned()).into_future());
        let done = tokio::select! {
            done = &mut serving => done.unwrap_or_else(|e| Err(io::Error::other(e))),
            _ = end => Ok(()),
        };
        i.stop.cancel();
        i.connections.close();
        i.calls.close();
        // What was started is finished, e.g. a commit. But nobody waits for ever.
        let _ = timeout(Duration::from_secs(10), i.calls.wait()).await;
        tokio::join!(i.sessions.close(), i.editor.close());
        i.together.hub.close().await;
        // Only so that they hear why.
        let _ = timeout(Duration::from_millis(500), i.connections.wait()).await;
        serving.abort();
        done
    }

    fn info(&self) -> WorkerInfo {
        let system = if cfg!(target_os = "macos") { "macos" } else { std::env::consts::OS };
        WorkerInfo {
            id: self.0.id.clone(), name: self.0.name.clone(), version: crate::VERSION.into(), system: system.into(), commands: self.0.commands,
            home: std::env::var("HOME").unwrap_or_default(),
        }
    }

    async fn create(&self, mut q: CreateSession) -> Result<SessionInfo, WorkerError> {
        // Checks it, and gives the one name of it that everything else uses too.
        q.folder = self.0.folders.add_folder(AddFolder { path: q.folder, name: None }).await?.path;
        // Before the session is opened, as its space decides what it gets.
        self.0.together.add_folder(&q.folder, q.space).await;
        let s = self.0.sessions.create(q).await?;
        self.0.folders.folder_used(&s.folder).await;
        self.0.folders.warm(&s.folder);
        Ok(s)
    }
    async fn prompt(&self, q: Prompt, device: Option<String>) -> Result<SessionInfo, WorkerError> {
        self.keep_uploads(&q.parts).await?;
        for p in &q.parts {
            if let PromptPart::File { path, .. } = p {
                self.0.folders.used(&q.session, path);
            }
        }
        self.0.sessions.prompt(q, device).await
    }
    async fn change_queue(&self, q: ChangeQueue) -> Result<(), WorkerError> {
        self.keep_uploads(&q.parts).await?;
        self.0.sessions.change_queue(q).await
    }
    /// Right away: the message can wait for longer than unused files are kept.
    async fn keep_uploads(&self, parts: &[PromptPart]) -> Result<(), WorkerError> {
        for p in parts {
            if let PromptPart::Upload { id, .. } = p {
                self.0.folders.use_upload(id).await?;
            }
        }
        Ok(())
    }
    /// Its jobs are ended by [`Parts`], as those of a sub-agent of it are.
    async fn delete(&self, session: &str) -> Result<(), WorkerError> {
        let uploads = self.0.sessions.uploads(session).await;
        self.0.sessions.delete(session).await?;
        self.0.folders.forget_session(session);
        for id in uploads {
            self.0.folders.drop_upload(&id).await;
        }
        Ok(())
    }
    async fn pull_requests(&self, session: &str) -> Result<Vec<PullRequestInfo>, WorkerError> {
        Ok(self.0.folders.pull_requests(self.0.sessions.pull_requests(session).await?).await)
    }
    async fn link_pull_request(&self, q: LinkPullRequest) -> Result<(), WorkerError> {
        let url = Folders::pull_request_url(&q.url)?;
        self.0.sessions.add_to_log(&q.session, LogItem::PullRequest { url, linked: q.linked }).await
    }

    async fn preview(&self, q: PreviewCheckpoint) -> Result<CheckpointPreview, WorkerError> {
        let folder = canonical(&q.folder);
        let (mut preview, since) = self.0.folders.preview_checkpoint(q).await?;
        let all = [false, true].into_iter().flat_map(|archived| self.0.sessions.list(archived));
        let there: HashSet<_> = all.filter(|s| s.used >= since && s.status != Status::New && canonical(&s.folder) == folder).map(|s| s.id).collect();
        preview.sessions = there.into_iter().collect();
        preview.sessions.sort();
        Ok(preview)
    }
    async fn restore(&self, q: RestoreCheckpoint) -> Result<CheckpointInfo, WorkerError> {
        let folder = canonical(&q.folder);
        self.0.folders.restore_checkpoint(q, || self.0.sessions.working_in(&folder)).await
    }

    async fn start_job(&self, mut q: StartJob) -> Result<RunInfo, WorkerError> {
        self.known(&mut q.folder, q.session.as_deref())?;
        self.0.runs.job(q).await
    }
    async fn open_terminal(&self, mut q: OpenTerminal) -> Result<RunInfo, WorkerError> {
        self.known(&mut q.folder, q.session.as_deref())?;
        self.0.runs.terminal(q).await
    }
    /// A run of a session that does not exist would never be found again.
    fn known(&self, folder: &mut String, session: Option<&str>) -> Result<(), WorkerError> {
        if !self.0.commands {
            return Err(WorkerError::CommandsOff);
        }
        if !Path::new(folder).is_absolute() {
            return Err(WorkerError::PathWrong { path: folder.clone(), why: "The whole path is needed.".into() });
        }
        *folder = canonical(folder);
        if self.0.root.as_ref().is_some_and(|r| !Path::new(folder).starts_with(r)) {
            return Err(WorkerError::PathWrong { path: folder.clone(), why: "Only folders in the one from the settings can be used.".into() });
        }
        session.map_or(Ok(()), |s| self.0.sessions.info(s).map(drop))
    }
}
/// As it is, if it does not exist.
fn canonical(path: &str) -> String {
    std::fs::canonicalize(path).ok().and_then(|p| p.into_os_string().into_string().ok()).unwrap_or_else(|| path.into())
}
