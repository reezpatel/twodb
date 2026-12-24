//! `shared.sqlite`: values of plugins for the whole server.
use crate::{Keys, Workspaces, files::Inner};
use rusqlite::Connection;
use std::{collections::{BTreeSet, HashMap, HashSet}, path::Path};
use twodb_contract::{Error, Result, UserId, WorkspaceId, kernel::server_place};

const TABLES: &str = "
    CREATE TABLE IF NOT EXISTS _kernel_kv(plugin TEXT, secret INTEGER, key TEXT, value BLOB NOT NULL, PRIMARY KEY(plugin, secret, key)) STRICT, WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS _kernel_claim(plugin TEXT, name TEXT, workspace TEXT NOT NULL, PRIMARY KEY(plugin, name)) STRICT, WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS _kernel_plugin_off(plugin TEXT PRIMARY KEY) STRICT, WITHOUT ROWID;";

pub(crate) fn plugins_off(c: &Connection) -> Result<BTreeSet<String>> {
    let mut q = c.prepare("SELECT plugin FROM _kernel_plugin_off").map_err(Error::internal)?;
    q.query_map([], |r| r.get(0)).and_then(|r| r.collect()).map_err(Error::internal)
}

pub(crate) fn open(folder: &Path, keys: &Keys, known: impl Fn(&WorkspaceId) -> bool) -> Result<Connection> {
    let c = Connection::open(folder.join("shared.sqlite")).map_err(Error::internal)?;
    c.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;").and_then(|_| c.execute_batch(TABLES)).map_err(Error::internal)?;
    keys.renew(&c, server_place())?;
    // If the server stopped while it deleted a workspace.
    let claims: Vec<String> = {
        let mut q = c.prepare("SELECT DISTINCT workspace FROM _kernel_claim").map_err(Error::internal)?;
        q.query_map([], |r| r.get(0)).and_then(|r| r.collect()).map_err(Error::internal)?
    };
    for w in claims.iter().filter(|w| !w.parse().is_ok_and(|id| known(&id))) {
        c.execute("DELETE FROM _kernel_claim WHERE workspace = ?1", [w]).map_err(Error::internal)?;
    }
    Ok(c)
}

impl Inner {
    pub(crate) fn release_claims(&self, id: WorkspaceId) {
        let c = self.shared.lock().unwrap_or_else(|e| e.into_inner());
        if let Err(e) = c.execute("DELETE FROM _kernel_claim WHERE workspace = ?1", [id.to_string()]) {
            tracing::warn!(workspace = %id, "names of a deleted workspace are released at the next start: {e}");
        }
    }
}

impl Workspaces {
    /// One transaction in the file with the values of the whole server. If `f` fails, nothing is saved.
    pub async fn shared<T: Send + 'static>(&self, f: impl FnOnce(&Connection) -> Result<T> + Send + 'static) -> Result<T> {
        let all = self.clone();
        crate::files::blocking(move || {
            let c = all.0.shared.lock().unwrap_or_else(|e| e.into_inner());
            let tx = c.unchecked_transaction().map_err(Error::internal)?;
            let done = f(&tx)?;
            tx.commit().map_err(Error::internal)?;
            Ok(done)
        })
        .await
    }

    /// Whether the plugin was switched off for the whole server.
    pub fn is_plugin_off(&self, plugin: &str) -> bool {
        self.0.off.read().unwrap_or_else(|e| e.into_inner()).contains(plugin)
    }
    /// Its jobs and schedules wait while it is off. `check` gets the plugins that are off now, and can
    /// refuse the change.
    pub async fn set_plugin_off(&self, plugin: &str, off: bool, check: impl FnOnce(&BTreeSet<String>) -> Result<()> + Send + 'static) -> Result<()> {
        let (all, plugin) = (self.clone(), plugin.to_string());
        self.shared(move |c| {
            check(&plugins_off(c)?)?;
            let q = if off { "INSERT OR IGNORE INTO _kernel_plugin_off VALUES(?1)" } else { "DELETE FROM _kernel_plugin_off WHERE plugin = ?1" };
            c.execute(q, [plugin]).map_err(Error::internal)?;
            // Before others can change it again.
            *all.0.off.write().unwrap_or_else(|e| e.into_inner()) = plugins_off(c)?;
            Ok(())
        })
        .await?;
        for id in self.list() {
            self.0.waker.wake(id, 0);
        }
        self.0.waker.list_changed.notify_one();
        Ok(())
    }

    /// Users whose account is disabled. For [`check`](crate::Workspace::check) they are strangers, so
    /// neither their calls nor their jobs run.
    pub fn set_disabled_users(&self, users: HashSet<UserId>) {
        *self.0.disabled.write().unwrap_or_else(|e| e.into_inner()) = users;
    }
    /// The names of all users, which only the program that hosts the plugins knows.
    pub fn set_user_names(&self, names: HashMap<UserId, String>) {
        *self.0.names.write().unwrap_or_else(|e| e.into_inner()) = names;
    }
    pub fn set_user_name(&self, user: UserId, name: &str) {
        self.0.names.write().unwrap_or_else(|e| e.into_inner()).insert(user, name.into());
    }
    pub fn user_name(&self, user: UserId) -> Option<String> {
        self.0.names.read().unwrap_or_else(|e| e.into_inner()).get(&user).cloned()
    }
    pub(crate) fn is_disabled(&self, user: UserId) -> bool {
        self.0.disabled.read().unwrap_or_else(|e| e.into_inner()).contains(&user)
    }
}
