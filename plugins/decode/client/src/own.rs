//! The worker of this machine.
use serde::Serialize;
use std::{env, fs, path::{Path, PathBuf}, time::Duration};
use serde_json::json;
use tokio::time::{Instant, sleep};
use twodb_client::Workspace;
use twodb_contract::{Error, Result};
use worker_api::{HubState, ReadHub, ListSessions, SignInHub, Status, WorkerInfo};
use worker_client::{Connection, Editor, EditorAddress, Place, UNREACHABLE, open};

/// Until the names have arrived too.
const SIGN_IN: Duration = Duration::from_secs(60);
const LOOK: Duration = Duration::from_millis(500);

#[derive(Debug, Clone)]
pub struct Own {
    data: PathBuf,
}
#[derive(Debug, Clone, Serialize)]
pub struct OwnState {
    pub info: WorkerInfo,
    pub hub: HubState,
    /// So many sessions would be interrupted by a restart.
    pub working: usize,
}

impl Own {
    pub fn new(data: impl Into<PathBuf>) -> Own {
        Own { data: data.into() }
    }
    /// Where `twodb-worker` has its data if nobody says something else.
    pub fn usual() -> Option<Own> {
        let home = env::var_os("HOME").map(PathBuf::from).filter(|h| h.is_absolute())?;
        Some(Own::new(home.join(if cfg!(target_os = "macos") { "Library/Application Support/twodb-worker" } else { ".local/share/twodb-worker" })))
    }
    pub fn data(&self) -> &Path {
        &self.data
    }

    /// `worker.unreachable` if it does not run.
    pub async fn connect(&self, device: &str) -> Result<(Connection, WorkerInfo)> {
        let (c, info, _) = self.reach(device).await?;
        Ok((c, info))
    }
    /// An address on this device for its editor.
    pub async fn editor(&self, device: &str) -> Result<EditorAddress> {
        let (me, device) = (self.clone(), device.to_owned());
        EditorAddress::start(Editor::new(Box::new(move || {
            let (me, device) = (me.clone(), device.clone());
            Box::pin(async move { me.reach(&device).await.map(|(c, _, place)| (c, place)) })
        })))
        .await
    }
    async fn reach(&self, device: &str) -> Result<(Connection, WorkerInfo, Place)> {
        let read = |name: &str| fs::read_to_string(self.data.join(name)).map(|t| t.trim().to_string());
        let (Ok(address), Ok(key)) = (read("address"), read("key")) else { return Err(Error::new(UNREACHABLE, "The worker of this machine does not run.")) };
        let place = Place::Here { address, key };
        let (c, signed) = open(&place, None, device).await?;
        Ok((c, signed.worker, place))
    }
    pub async fn state(&self) -> Result<OwnState> {
        let (mut c, info) = self.connect("App").await?;
        let hub = c.ask(ReadHub).await?;
        let working = c.ask(ListSessions { archived: false }).await?.iter().filter(|s| s.status == Status::Working).count();
        Ok(OwnState { info, hub, working })
    }
    /// Signs it in to the server and workspace of the app, which allows it itself. The worker gets a key of its own that can do much less.
    pub async fn sign_in(&self, w: &Workspace) -> Result<OwnState> {
        let (mut c, _) = self.connect("App").await?;
        if let Some(h) = c.ask(ReadHub).await?.home {
            let here = w.home();
            if (h.workspace, h.user) == (here.workspace, here.user) {
                return self.state().await;
            }
            return Err(Error::new("worker.signed_in", format!("It is signed in to {} as {} already. Sign it out there first.", h.workspace_name, h.user_name)));
        }
        let code = c.ask(SignInHub { server: w.home().server.clone() }).await?.code;
        w.call_json_in("kernel.pairing.approve", json!({ "code": code }), &[]).await?;
        let end = Instant::now() + SIGN_IN;
        loop {
            sleep(LOOK).await;
            let hub = c.ask(ReadHub).await?;
            if hub.home.as_ref().is_some_and(|h| h.synced.is_some()) {
                break;
            }
            if hub.home.is_none() && hub.code.is_none() || Instant::now() > end {
                return Err(Error::new("worker.not_signed_in", hub.problem.unwrap_or_else(|| "The worker could not be signed in.".into())));
            }
        }
        // The app has to know its new entry in the list.
        w.sync_now().await?;
        self.state().await
    }
}
