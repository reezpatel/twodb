//! Connections to workers on other machines.
use crate::{Decode, blocking, shared::missing};
use async_trait::async_trait;
use decode_api::{CreateTicket, WorkerRow};
use std::{collections::BTreeMap, sync::{Arc, Mutex}};
use twodb_client::{HomeId, Secrets, Workspace};
use twodb_contract::{Error, Id, Result};
use worker_client::{Connection, Editor, EditorAddress, Place, Tickets, UNREACHABLE, Visitor, open};

/// One for each worker. They work only there, and only a few minutes without the hub.
pub(crate) struct Keys {
    secrets: Arc<dyn Secrets>,
    name: String,
    /// Two connections that begin together must not lose the key of the other one.
    changing: Mutex<()>,
}
type All = BTreeMap<String, String>;
impl Keys {
    pub fn new(secrets: Arc<dyn Secrets>, home: HomeId) -> Keys {
        Keys { secrets, name: format!("decode.workers/{home}"), changing: Mutex::new(()) }
    }
    fn all(&self) -> Result<All> {
        Ok(self.secrets.get(&self.name)?.and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default())
    }
    fn set(&self, worker: Id<WorkerRow>, key: String) -> Result<()> {
        let _one = self.changing.lock().unwrap_or_else(|e| e.into_inner());
        let mut all = self.all()?;
        all.insert(worker.to_string(), key);
        self.secrets.set(&self.name, &serde_json::to_string(&all).map_err(Error::internal)?)
    }
    pub fn forget(&self) -> Result<()> {
        self.secrets.delete(&self.name)
    }
}

struct FromHub(Workspace, Id<WorkerRow>);
#[async_trait]
impl Tickets for FromHub {
    async fn ticket(&self) -> Result<String> {
        Ok(self.0.call_in(CreateTicket { worker: self.1 }, &[]).await?.ticket)
    }
}

impl Decode {
    /// Connects to a worker of this user on another machine. `worker.unreachable` if that is not possible now.
    pub async fn connect(&self, worker: Id<WorkerRow>, device: &str) -> Result<Connection> {
        Ok(self.reach(worker, device).await?.0)
    }
    /// An address on this device for the editor of a worker.
    pub async fn editor(&self, worker: Id<WorkerRow>, device: &str) -> Result<EditorAddress> {
        let (me, device) = (self.clone(), device.to_owned());
        EditorAddress::start(Editor::new(Box::new(move || {
            let (me, device) = (me.clone(), device.clone());
            Box::pin(async move { me.reach(worker, &device).await })
        })))
        .await
    }
    async fn reach(&self, worker: Id<WorkerRow>, device: &str) -> Result<(Connection, Place)> {
        let (w, keys) = (self.w.clone(), self.keys.clone());
        let (row, key) = blocking(move || {
            let row = w.read(|r| r.get(&worker))?.ok_or_else(missing)?;
            // Without the keychain, the hub can still say who this is.
            Ok::<(WorkerRow, _), Error>((row, keys.all().unwrap_or_default().remove(&worker.to_string())))
        })
        .await?;
        let (Some(address), Some(fingerprint)) = (row.address, row.fingerprint) else {
            return Err(Error::new(UNREACHABLE, "This worker can only be used on its own machine."));
        };
        let place = Place::There { address, fingerprint };
        let visitor = Visitor { tickets: Arc::new(FromHub(self.w.clone(), worker)), key, keep: true };
        let (c, signed) = open(&place, Some(visitor), device).await?;
        if let Some(key) = signed.key {
            let keys = self.keys.clone();
            // Without it, the next connection only needs the hub.
            let _ = blocking(move || keys.set(worker, key)).await;
        }
        Ok((c, place))
    }
}
