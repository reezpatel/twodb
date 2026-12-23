//! Two small stores for values that do not need a table.
use crate::{
    Cx, Db, Error, PluginInfo, Result, Tx, WorkspaceId,
    db::{RawTx, one},
    runtime::{Connection, Host},
};
use serde::{Serialize, de::DeserializeOwned};
use std::{
    fmt,
    sync::{Arc, Mutex},
};

const LONGEST_KEY: usize = 256;
const LARGEST_VALUE: usize = 64 * 1024;

/// A value that must not get out. It prints as `***` and cannot be part of a reply.
#[derive(Clone, PartialEq)]
pub struct Secret<T>(T);
impl<T> Secret<T> {
    pub fn new(value: T) -> Self {
        Secret(value)
    }
    /// The value itself. Do not log it.
    pub fn reveal(&self) -> &T {
        &self.0
    }
    pub fn into_revealed(self) -> T {
        self.0
    }
}
impl<T> fmt::Debug for Secret<T> {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("***")
    }
}

/// See [`Cx::kv`](crate::Cx::kv). Each function is a transaction of its own.
pub struct Kv<P>(pub(crate) Db<P>);
/// See [`Cx::encrypted_kv`](crate::Cx::encrypted_kv). Each function is a transaction of its own.
pub struct EncryptedKv<P>(pub(crate) Db<P>);
/// [`Kv`] as part of a transaction.
pub struct TxKv<'t, 'a, P>(pub(crate) &'t Tx<'a, P>);
/// [`EncryptedKv`] as part of a transaction.
pub struct TxEncryptedKv<'t, 'a, P>(pub(crate) &'t Tx<'a, P>);

macro_rules! store {
    ($store:ident $tx:ident $secret:literal $via:ident) => {
        impl<P: PluginInfo> $store<P> {
            pub async fn set<T: Serialize>(&self, key: &str, value: &T) -> Result<()> {
                let (key, value) = (key.to_string(), to_json(value)?);
                self.0.tx(move |tx| tx.raw.kv_set(P::MANIFEST.id, $secret, &key, value)).await
            }
            /// True if there was one.
            pub async fn delete(&self, key: &str) -> Result<bool> {
                let key = key.to_string();
                self.0.tx(move |tx| tx.$via().delete(&key)).await
            }
            /// The keys that start with `prefix`, sorted.
            pub async fn list(&self, prefix: &str) -> Result<Vec<String>> {
                let prefix = prefix.to_string();
                self.0.tx(move |tx| tx.$via().list(&prefix)).await
            }
        }
        impl<P: PluginInfo> $tx<'_, '_, P> {
            pub fn set<T: Serialize>(&self, key: &str, value: &T) -> Result<()> {
                self.0.raw.kv_set(P::MANIFEST.id, $secret, key, to_json(value)?)
            }
            /// True if there was one.
            pub fn delete(&self, key: &str) -> Result<bool> {
                self.0.raw.kv_delete(P::MANIFEST.id, $secret, key)
            }
            /// The keys that start with `prefix`, sorted.
            pub fn list(&self, prefix: &str) -> Result<Vec<String>> {
                self.0.raw.kv_list(P::MANIFEST.id, $secret, prefix)
            }
        }
    };
}
store!(Kv TxKv false kv_unchecked);
store!(EncryptedKv TxEncryptedKv true encrypted_kv_unchecked);

impl<P: PluginInfo> Kv<P> {
    pub async fn get<T: DeserializeOwned + Send + 'static>(&self, key: &str) -> Result<Option<T>> {
        let key = key.to_string();
        self.0.tx(move |tx| tx.kv_unchecked().get(&key)).await
    }
}
impl<P: PluginInfo> EncryptedKv<P> {
    pub async fn get<T: DeserializeOwned + Send + 'static>(&self, key: &str) -> Result<Option<Secret<T>>> {
        let key = key.to_string();
        self.0.tx(move |tx| tx.encrypted_kv_unchecked().get(&key)).await
    }
}
impl<P: PluginInfo> TxKv<'_, '_, P> {
    pub fn get<T: DeserializeOwned>(&self, key: &str) -> Result<Option<T>> {
        self.0.raw.kv_get(P::MANIFEST.id, false, key)?.map(|v| from_json(key, &v)).transpose()
    }
}
impl<P: PluginInfo> TxEncryptedKv<'_, '_, P> {
    pub fn get<T: DeserializeOwned>(&self, key: &str) -> Result<Option<Secret<T>>> {
        self.0.raw.kv_get(P::MANIFEST.id, true, key)?.map(|v| from_json(key, &v).map(Secret)).transpose()
    }
}

fn to_json(value: &impl Serialize) -> Result<Vec<u8>> {
    let v = serde_json::to_vec(value).map_err(Error::internal)?;
    if v.len() > LARGEST_VALUE {
        return Err(Error::internal(format!("a value of {} bytes is too large for a key-value store; use a table or a file", v.len())));
    }
    Ok(v)
}
fn from_json<T: DeserializeOwned>(key: &str, v: &[u8]) -> Result<T> {
    // Without the reason, because it may quote the value.
    serde_json::from_slice(v).map_err(|_| Error::internal(format!("the value of {key:?} has another type")))
}

impl RawTx<'_> {
    fn at<'a>(&'a self, plugin: &'a str, secret: bool) -> At<'a> {
        At { db: self.db, host: &*self.context.host, place: self.context.scope.workspace, plugin, secret }
    }
    fn kv_set(&self, plugin: &str, secret: bool, key: &str, value: Vec<u8>) -> Result<()> {
        self.at(plugin, secret).set(key, value)
    }
    fn kv_get(&self, plugin: &str, secret: bool, key: &str) -> Result<Option<Vec<u8>>> {
        self.at(plugin, secret).get(key)
    }
    fn kv_delete(&self, plugin: &str, secret: bool, key: &str) -> Result<bool> {
        self.at(plugin, secret).delete(key)
    }
    fn kv_list(&self, plugin: &str, secret: bool, prefix: &str) -> Result<Vec<String>> {
        self.at(plugin, secret).list(prefix)
    }
}

/// One store of one plugin.
struct At<'a> {
    db: &'a Connection,
    host: &'a dyn Host,
    /// The workspace, or `server_place`.
    place: WorkspaceId,
    plugin: &'a str,
    secret: bool,
}
fn good_key(key: &str) -> Result<()> {
    if key.is_empty() || key.len() > LONGEST_KEY || key.contains('\0') {
        return Err(Error::internal(format!("a key needs 1 to {LONGEST_KEY} bytes")));
    }
    Ok(())
}
impl At<'_> {
    fn set(&self, key: &str, value: Vec<u8>) -> Result<()> {
        good_key(key)?;
        let value = if self.secret { self.host.seal(self.place, self.plugin, key, &value)? } else { value };
        let mut q = self.db.prepare_cached("INSERT OR REPLACE INTO _kernel_kv(plugin, secret, key, value) VALUES(?1, ?2, ?3, ?4)").map_err(Error::internal)?;
        q.execute((self.plugin, self.secret, key, value)).map_err(Error::internal)?;
        Ok(())
    }
    fn get(&self, key: &str) -> Result<Option<Vec<u8>>> {
        let q = "SELECT value FROM _kernel_kv WHERE plugin = ?1 AND secret = ?2 AND key = ?3";
        match one(self.db, q, (self.plugin, self.secret, key), |r| r.get::<_, Vec<u8>>(0))? {
            Some(v) if self.secret => self.host.unseal(self.place, self.plugin, key, &v).map(Some),
            v => Ok(v),
        }
    }
    fn delete(&self, key: &str) -> Result<bool> {
        let mut q = self.db.prepare_cached("DELETE FROM _kernel_kv WHERE plugin = ?1 AND secret = ?2 AND key = ?3").map_err(Error::internal)?;
        Ok(q.execute((self.plugin, self.secret, key)).map_err(Error::internal)? > 0)
    }
    fn list(&self, prefix: &str) -> Result<Vec<String>> {
        let sql = "SELECT key FROM _kernel_kv WHERE plugin = ?1 AND secret = ?2 AND key >= ?3 AND substr(key, 1, length(?3)) = ?3 ORDER BY key";
        let mut q = self.db.prepare_cached(sql).map_err(Error::internal)?;
        let rows = q.query_map((self.plugin, self.secret, prefix), |r| r.get(0)).map_err(Error::internal)?;
        rows.collect::<rusqlite::Result<_>>().map_err(Error::internal)
    }
}

/// See [`Cx::server_kv`]. It cannot be part of a transaction, because it is another file.
pub struct ServerKv<P>(pub(crate) Cx<P>);
/// See [`Cx::server_encrypted_kv`].
pub struct ServerEncryptedKv<P>(pub(crate) Cx<P>);

async fn shared<P: PluginInfo, T: Send + 'static>(cx: &Cx<P>, secret: bool, f: impl FnOnce(&At) -> Result<T> + Send + 'static) -> Result<T> {
    let (host, result) = (cx.context.host.clone(), Arc::new(Mutex::new(None)));
    let (h, to) = (host.clone(), result.clone());
    let work = move |db: &Connection| {
        let r = f(&At { db, host: &*h, place: crate::kernel::server_place(), plugin: P::MANIFEST.id, secret });
        let save = r.is_ok();
        *to.lock().expect("not used elsewhere") = Some(r);
        save
    };
    let saved = host.shared(Box::new(work)).await;
    let result = result.lock().expect("not used elsewhere").take();
    match (result, saved) {
        (Some(Err(e)), _) | (_, Err(e)) => Err(e),
        (Some(ok), _) => ok,
        (None, Ok(())) => Err(Error::internal("the transaction did not run")),
    }
}
macro_rules! server_store {
    ($store:ident $secret:literal) => {
        impl<P: PluginInfo> $store<P> {
            pub async fn set<T: Serialize>(&self, key: &str, value: &T) -> Result<()> {
                may_write(&self.0)?;
                let (key, value) = (key.to_string(), to_json(value)?);
                shared(&self.0, $secret, move |s| s.set(&key, value)).await
            }
            /// True if there was one.
            pub async fn delete(&self, key: &str) -> Result<bool> {
                may_write(&self.0)?;
                let key = key.to_string();
                shared(&self.0, $secret, move |s| s.delete(&key)).await
            }
            /// The keys that start with `prefix`, sorted.
            pub async fn list(&self, prefix: &str) -> Result<Vec<String>> {
                let prefix = prefix.to_string();
                shared(&self.0, $secret, move |s| s.list(&prefix)).await
            }
        }
    };
}
server_store!(ServerKv false);
server_store!(ServerEncryptedKv true);

fn may_write<P>(cx: &Cx<P>) -> Result<()> {
    if cx.context.admin_method { Ok(()) } else { Err(Error::internal("values of the whole server can only be changed in a method with only = \"super_admin\"")) }
}

impl<P: PluginInfo> ServerKv<P> {
    pub async fn get<T: DeserializeOwned + Send + 'static>(&self, key: &str) -> Result<Option<T>> {
        let key = key.to_string();
        shared(&self.0, false, move |s| s.get(&key)?.map(|v| from_json(&key, &v)).transpose()).await
    }

    /// Notes that this workspace has `name`, e.g. a website address. `claim.taken` if another one has
    /// it. Every method can do this, so check in your own who may. Deleting the workspace releases it.
    pub async fn claim(&self, name: &str) -> Result<()> {
        good_key(name)?;
        let (name, workspace) = (name.to_string(), self.0.context.scope.workspace);
        shared(&self.0, false, move |s| {
            let mut q = s.db.prepare_cached("INSERT INTO _kernel_claim(plugin, name, workspace) VALUES(?1, ?2, ?3) ON CONFLICT DO NOTHING").map_err(Error::internal)?;
            q.execute((s.plugin, &name, workspace.to_string())).map_err(Error::internal)?;
            if claimed(s, &name)? == Some(workspace) { Ok(()) } else { Err(Error::new("claim.taken", "This is already in use.")) }
        })
        .await
    }
    /// True if this workspace had it.
    pub async fn release(&self, name: &str) -> Result<bool> {
        let (name, workspace) = (name.to_string(), self.0.context.scope.workspace);
        shared(&self.0, false, move |s| {
            let mut q = s.db.prepare_cached("DELETE FROM _kernel_claim WHERE plugin = ?1 AND name = ?2 AND workspace = ?3").map_err(Error::internal)?;
            Ok(q.execute((s.plugin, name, workspace.to_string())).map_err(Error::internal)? > 0)
        })
        .await
    }
    /// Which workspace has it.
    pub async fn claimed_by(&self, name: &str) -> Result<Option<WorkspaceId>> {
        let name = name.to_string();
        shared(&self.0, false, move |s| claimed(s, &name)).await
    }
}
impl<P: PluginInfo> ServerEncryptedKv<P> {
    pub async fn get<T: DeserializeOwned + Send + 'static>(&self, key: &str) -> Result<Option<Secret<T>>> {
        let key = key.to_string();
        shared(&self.0, true, move |s| s.get(&key)?.map(|v| from_json(&key, &v).map(Secret)).transpose()).await
    }
}
fn claimed(s: &At, name: &str) -> Result<Option<WorkspaceId>> {
    let q = "SELECT workspace FROM _kernel_claim WHERE plugin = ?1 AND name = ?2";
    let found = one(s.db, q, (s.plugin, name), |r| r.get::<_, String>(0))?;
    found.map(|w| w.parse().map_err(Error::internal)).transpose()
}
