//! Encrypts the values of the encrypted key-value store.
use chacha20poly1305::{
    Key, KeyInit, XChaCha20Poly1305, XNonce,
    aead::{Aead, Payload},
};
use rusqlite::{Connection, params};
use sha2::{Digest, Sha256};
use std::{fmt, str::FromStr};
use twodb_contract::{Error, Result, WorkspaceId};

const ID: usize = 8;
const NONCE: usize = 24;

/// 32 random bytes that are not in the database. Written as 64 hex digits.
#[derive(Clone)]
pub struct MasterKey {
    id: [u8; ID],
    cipher: XChaCha20Poly1305,
}

impl MasterKey {
    pub fn new(key: [u8; 32]) -> Self {
        let hash = Sha256::new().chain_update("twodb master key").chain_update(key).finalize();
        MasterKey { id: hash[..ID].try_into().expect("long enough"), cipher: XChaCha20Poly1305::new(&Key::from(key)) }
    }
}
impl fmt::Debug for MasterKey {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("MasterKey(***)")
    }
}
impl FromStr for MasterKey {
    type Err = Error;
    fn from_str(s: &str) -> Result<Self> {
        let s = s.trim();
        let bad = || Error::new("master_key_invalid", "The master key must be 64 hex digits.");
        if s.len() != 64 || !s.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(bad());
        }
        let mut key = [0; 32];
        for (i, b) in key.iter_mut().enumerate() {
            *b = u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).map_err(|_| bad())?;
        }
        Ok(MasterKey::new(key))
    }
}

/// The master key, and earlier ones whose values are still to be encrypted again.
#[derive(Debug, Clone, Default)]
pub struct Keys {
    pub current: Option<MasterKey>,
    pub old: Vec<MasterKey>,
}

/// Ties a value to its place, so a copied row does not work elsewhere.
fn place(workspace: WorkspaceId, plugin: &str, key: &str) -> Vec<u8> {
    format!("{workspace}\0{plugin}\0{key}").into_bytes()
}

impl Keys {
    pub fn seal(&self, workspace: WorkspaceId, plugin: &str, key: &str, plain: &[u8]) -> Result<Vec<u8>> {
        let master = self.current.as_ref().ok_or_else(|| Error::internal("there is no master key"))?;
        let mut nonce = [0; NONCE];
        getrandom::fill(&mut nonce).map_err(Error::internal)?;
        let payload = Payload { msg: plain, aad: &place(workspace, plugin, key) };
        let sealed = master.cipher.encrypt(&XNonce::from(nonce), payload).map_err(Error::internal)?;
        Ok([&master.id[..], &nonce, &sealed].concat())
    }

    pub fn unseal(&self, workspace: WorkspaceId, plugin: &str, key: &str, sealed: &[u8]) -> Result<Vec<u8>> {
        let fail = |why| Error { detail: Some(format!("{plugin}: {key}: {why}")), ..Error::new("secret_unreadable", "A stored secret cannot be read.") };
        let (id, rest) = sealed.split_at_checked(ID).ok_or_else(|| fail("damaged"))?;
        let (nonce, sealed) = rest.split_at_checked(NONCE).ok_or_else(|| fail("damaged"))?;
        let master = self.current.iter().chain(&self.old).find(|k| k.id == id).ok_or_else(|| fail("encrypted with another master key"))?;
        let nonce: [u8; NONCE] = nonce.try_into().expect("just split");
        let payload = Payload { msg: sealed, aad: &place(workspace, plugin, key) };
        master.cipher.decrypt(&XNonce::from(nonce), payload).map_err(|_| fail("damaged"))
    }

    /// Encrypts values of old keys with the current one. Runs when a file is opened.
    pub(crate) fn renew(&self, c: &Connection, workspace: WorkspaceId) -> Result<()> {
        let Some(current) = self.current.as_ref().filter(|_| !self.old.is_empty()) else { return Ok(()) };
        let tx = c.unchecked_transaction().map_err(Error::internal)?;
        let stale: Vec<(String, String, Vec<u8>)> = {
            let mut q = tx.prepare("SELECT plugin, key, value FROM _kernel_kv WHERE secret = 1 AND substr(value, 1, ?1) <> ?2").map_err(Error::internal)?;
            let rows = q.query_map(params![ID as i64, &current.id[..]], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(Error::internal)?;
            rows.collect::<rusqlite::Result<_>>().map_err(Error::internal)?
        };
        for (plugin, key, value) in stale {
            match self.unseal(workspace, &plugin, &key, &value).and_then(|plain| self.seal(workspace, &plugin, &key, &plain)) {
                Ok(new) => {
                    tx.execute("UPDATE _kernel_kv SET value = ?3 WHERE plugin = ?1 AND secret = 1 AND key = ?2", params![plugin, key, new])
                        .map_err(Error::internal)?;
                }
                // The workspace can still be used without it.
                Err(e) => tracing::error!(%workspace, "{}", e.detail.unwrap_or_default()),
            }
        }
        tx.commit().map_err(Error::internal)
    }
}
