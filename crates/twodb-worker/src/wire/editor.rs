//! code-server, as an editor in the apps. It listens on a socket that only this user can open; `/editor/` passes everything on to it,
//! for those who show a key. It runs from the first use until this program ends, or until nobody has used it for a while.
use super::{Worker, apps::hash, install::Install};
use axum::{
    body::Body,
    extract::{Request, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use std::{
    collections::HashMap,
    fs::{self, File},
    io,
    os::unix::fs::DirBuilderExt,
    path::{Path, PathBuf},
    process::Stdio,
    sync::Mutex,
    time::Duration,
};
use tokio::{
    net::UnixStream,
    process::{Child, ChildStdin, Command},
    time::{Instant, sleep},
};
use twodb_contract::Error;
use tokio_util::sync::CancellationToken;
use worker_api::{EditorInfo, EditorReady, OpenEditor, WorkerError};
use worker_client::{Io, Passage};

const START: Duration = Duration::from_secs(60);
/// Without any page that has it open.
const IDLE: &str = "3600";
/// Whether an app on another machine may still be here.
const LOOK: Duration = Duration::from_secs(15);

pub(super) struct Editor {
    /// Its socket, its settings file, and what it said last.
    folder: PathBuf,
    /// The one of the settings. Then no other is used.
    program: Option<String>,
    install: Install,
    /// The program `decode-acp`: it ends everything that the editor has started.
    hold: PathBuf,
    runs: tokio::sync::Mutex<Option<(Child, Option<ChildStdin>)>>,
    /// By the hash of the key: which app has it.
    keys: Mutex<HashMap<String, Option<String>>>,
    to: Passage<Body>,
}
fn wrong(why: String) -> WorkerError {
    WorkerError::Wrong { why }
}

impl Editor {
    pub fn new(folder: PathBuf, program: Option<String>, hold: PathBuf) -> Self {
        let socket = folder.join("socket");
        let to = Passage::to(move || {
            let socket = socket.clone();
            async move { Ok(Box::new(UnixStream::connect(socket).await?) as Box<dyn Io>) }
        });
        Editor { install: Install::new(folder.join("program")), folder, program, hold, runs: Default::default(), keys: Mutex::default(), to }
    }
    /// That of the settings, or one that is on this machine anyway, or ours.
    fn program(&self) -> Result<Option<PathBuf>, WorkerError> {
        let Some(p) = &self.program else {
            return Ok(if super::runs::find("code-server") { Some("code-server".into()) } else { self.install.program() });
        };
        let there = if p.contains('/') { Path::new(p).is_file() } else { super::runs::find(p) };
        if !there {
            return Err(wrong(format!("The settings of the worker say that the editor is `{p}`, which is not installed on this machine. Without this setting, the worker gets one itself.")));
        }
        Ok(Some(p.into()))
    }
    /// Returns when it can be used.
    async fn run(&self, env: impl FnOnce() -> Vec<(String, String)>, stop: &CancellationToken) -> Result<(), WorkerError> {
        let program = match self.program()? {
            Some(p) => p,
            // Before the lock, which the end of the worker needs.
            None => self.install.wait(stop).await.map_err(wrong)?,
        };
        let mut runs = self.runs.lock().await;
        if let Some((child, _)) = runs.as_mut()
            && child.try_wait().is_ok_and(|e| e.is_none())
        {
            return Ok(());
        }
        *runs = None;
        let (log, config, socket) = (self.folder.join("log"), self.folder.join("config.yaml"), self.folder.join("socket"));
        let cannot = |e: io::Error| wrong(format!("The editor cannot be started: {e}."));
        fs::DirBuilder::new().recursive(true).mode(0o700).create(&self.folder).map_err(cannot)?;
        let _ = fs::remove_file(&socket);
        // The one of the user could tell it to listen elsewhere, or to ask for a password.
        fs::write(&config, "").map_err(cannot)?;
        let out = File::create(&log).map_err(cannot)?;
        let mut c = Command::new(&self.hold);
        c.args(["hold", "--"]).arg(&program);
        c.args(["--auth", "none", "--socket-mode", "600", "--idle-timeout-seconds", IDLE]);
        // Agents run in these folders without a question too.
        c.args(["--disable-telemetry", "--disable-update-check", "--disable-workspace-trust", "--disable-getting-started-override", "--disable-proxy"]);
        c.arg("--socket").arg(&socket).arg("--config").arg(&config);
        c.env_clear().envs(env().into_iter().filter(|(k, _)| !k.starts_with("VSCODE_") && !["PASSWORD", "HASHED_PASSWORD", "PORT"].contains(&&**k)));
        c.stdin(Stdio::piped()).stdout(out.try_clone().map_err(cannot)?).stderr(out).kill_on_drop(true);
        let mut child = c.spawn().map_err(cannot)?;
        let input = child.stdin.take();
        let start = Instant::now();
        while UnixStream::connect(&socket).await.is_err() {
            if child.try_wait().is_ok_and(|e| e.is_some()) || start.elapsed() > START {
                let said = fs::read_to_string(&log).unwrap_or_default();
                let last: Vec<_> = said.lines().rev().filter(|l| !l.trim().is_empty()).take(3).collect();
                return Err(wrong(format!("The editor did not start: {}", last.into_iter().rev().collect::<Vec<_>>().join(" "))));
            }
            sleep(Duration::from_millis(50)).await;
        }
        *runs = Some((child, input));
        Ok(())
    }
    /// It ends by itself once its input is closed.
    pub async fn close(&self) {
        if let Some((mut child, input)) = self.runs.lock().await.take() {
            drop(input);
            let _ = tokio::time::timeout(Duration::from_secs(5), child.wait()).await;
        }
    }
}

impl Worker {
    pub(super) fn prepare_editor(&self) -> Result<EditorReady, WorkerError> {
        if !self.0.commands {
            return Err(WorkerError::CommandsOff);
        }
        let e = &self.0.editor;
        let missing = if e.program()?.is_some() { None } else { e.install.go_on(&self.0.stop).map_err(wrong)? };
        let (got, size) = missing.unwrap_or_default();
        Ok(EditorReady { ready: missing.is_none(), got, size })
    }
    pub(super) async fn open_editor(&self, mut q: OpenEditor, app: Option<String>) -> Result<EditorInfo, WorkerError> {
        self.known(&mut q.folder, None)?;
        if !Path::new(&q.folder).is_dir() {
            return Err(WorkerError::PathWrong { path: q.folder, why: "This folder does not exist.".into() });
        }
        let e = &self.0.editor;
        e.run(|| self.0.runs.env(&[]), &self.0.stop).await?;
        let mut bytes = [0; 32];
        getrandom::fill(&mut bytes).map_err(|e| wrong(e.to_string()))?;
        let key = format!("twe_{}", bytes.map(|b| format!("{b:02x}")).concat());
        let mut keys = e.keys.lock().unwrap_or_else(|e| e.into_inner());
        // Those of apps that are gone for good.
        keys.retain(|_, a| a.as_ref().is_none_or(|a| self.has_app(a)));
        keys.insert(hash(&key), app);
        let folder: String = q.folder.bytes().map(|b| if b.is_ascii_alphanumeric() || b"/-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect();
        Ok(EditorInfo { key, query: format!("?folder={folder}") })
    }
}

pub(super) async fn editor(State(w): State<Worker>, r: Request) -> Response {
    let no = |status, e| super::server::refuse(status, e);
    let e = &w.0.editor;
    let key = r.headers().get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()?.strip_prefix("Bearer ")).map(hash);
    let app = key.and_then(|k| e.keys.lock().unwrap_or_else(|e| e.into_inner()).get(&k).cloned());
    let Some(app) = app else { return no(StatusCode::UNAUTHORIZED, Error::new("key.invalid", "Ask worker.editor.open for a key.")) };
    if let Some(app) = &app
        && !w.still_counts(app).await
    {
        return no(StatusCode::UNAUTHORIZED, Error::new("key.invalid", "This key does not count any more."));
    }
    // It ends by itself when nobody uses it.
    if let Err(e) = e.run(|| w.0.runs.env(&[]), &w.0.stop).await {
        return no(StatusCode::BAD_GATEWAY, twodb_contract::ContractError::into_error(e));
    }
    let path = r.uri().path_and_query().map_or("", |p| p.as_str());
    let path = path.strip_prefix("/editor").filter(|p| p.starts_with('/')).unwrap_or("/").to_owned();
    let until = {
        let w = w.clone();
        async move {
            let over = async {
                loop {
                    sleep(LOOK).await;
                    if let Some(app) = &app
                        && !w.still_counts(app).await
                    {
                        return;
                    }
                }
            };
            tokio::select! {
                _ = over => {}
                _ = w.0.stop.cancelled() => {}
            }
        }
    };
    match e.to.pass(r, &path, until).await {
        Ok(reply) => reply.map(Body::new).into_response(),
        Err(e) => no(StatusCode::BAD_GATEWAY, e),
    }
}
