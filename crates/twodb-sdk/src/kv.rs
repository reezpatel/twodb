//! Two small stores for values that do not need a table.
use crate::{
    Db, Error, PluginInfo, Result, Tx,
    db::{RawTx, one},
};
use serde::{Serialize, de::DeserializeOwned};
use std::fmt;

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
    fn kv_set(&self, plugin: &str, secret: bool, key: &str, value: Vec<u8>) -> Result<()> {
        if key.is_empty() || key.len() > LONGEST_KEY || key.contains('\0') {
            return Err(Error::internal(format!("a key needs 1 to {LONGEST_KEY} bytes")));
        }
        let scope = &self.context.scope;
        let value = if secret { self.context.host.seal(scope.workspace, plugin, key, &value)? } else { value };
        let mut q = self.db.prepare_cached("INSERT OR REPLACE INTO _kernel_kv(plugin, secret, key, value) VALUES(?1, ?2, ?3, ?4)").map_err(Error::internal)?;
        q.execute((plugin, secret, key, value)).map_err(Error::internal)?;
        Ok(())
    }
    fn kv_get(&self, plugin: &str, secret: bool, key: &str) -> Result<Option<Vec<u8>>> {
        let found = one(self.db, "SELECT value FROM _kernel_kv WHERE plugin = ?1 AND secret = ?2 AND key = ?3", (plugin, secret, key), |r| r.get::<_, Vec<u8>>(0))?;
        match found {
            Some(v) if secret => self.context.host.unseal(self.context.scope.workspace, plugin, key, &v).map(Some),
            v => Ok(v),
        }
    }
    fn kv_delete(&self, plugin: &str, secret: bool, key: &str) -> Result<bool> {
        let mut q = self.db.prepare_cached("DELETE FROM _kernel_kv WHERE plugin = ?1 AND secret = ?2 AND key = ?3").map_err(Error::internal)?;
        Ok(q.execute((plugin, secret, key)).map_err(Error::internal)? > 0)
    }
    fn kv_list(&self, plugin: &str, secret: bool, prefix: &str) -> Result<Vec<String>> {
        let sql = "SELECT key FROM _kernel_kv WHERE plugin = ?1 AND secret = ?2 AND key >= ?3 AND substr(key, 1, length(?3)) = ?3 ORDER BY key";
        let mut q = self.db.prepare_cached(sql).map_err(Error::internal)?;
        let rows = q.query_map((plugin, secret, prefix), |r| r.get(0)).map_err(Error::internal)?;
        rows.collect::<rusqlite::Result<_>>().map_err(Error::internal)
    }
}
