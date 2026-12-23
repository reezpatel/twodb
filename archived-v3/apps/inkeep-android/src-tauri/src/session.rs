//! Signed-in Console session. The whole record is sealed with the Keystore key and persisted in the
//! `session.json` plugin-store file; nothing secret is ever written in plaintext.

use serde::{Deserialize, Serialize};
use tauri_plugin_store::StoreExt;

use crate::keystore::{open, seal, Sealed};

pub const STORE_FILE: &str = "session.json";
pub const SESSION_KEY: &str = "session";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    /// Console origin, e.g. `https://twodb.unpatch.io` (no trailing slash).
    pub base: String,
    /// Workspace API key (`twodb_sk_…`) scoped to the `inkeep` plugin.
    pub api_key: String,
    pub workspace_id: String,
    pub workspace_name: String,
    pub user_name: String,
}

#[derive(Debug, thiserror::Error)]
pub enum SessionError {
    #[error("not signed in")]
    Missing,
    #[error(transparent)]
    Keystore(#[from] crate::keystore::KeystoreError),
    #[error("store: {0}")]
    Store(String),
    #[error("json: {0}")]
    Json(#[from] serde_json::Error),
}

impl From<tauri_plugin_store::Error> for SessionError {
    fn from(e: tauri_plugin_store::Error) -> Self {
        SessionError::Store(e.to_string())
    }
}

pub fn load(app: &tauri::AppHandle) -> Result<Session, SessionError> {
    let store = app.store(STORE_FILE)?;
    let raw = store.get(SESSION_KEY).ok_or(SessionError::Missing)?;
    let sealed: Sealed = serde_json::from_value(raw)?;
    let bytes = open(&sealed)?;
    Ok(serde_json::from_slice(&bytes)?)
}

pub fn save(app: &tauri::AppHandle, session: &Session) -> Result<(), SessionError> {
    let store = app.store(STORE_FILE)?;
    let sealed = seal(&serde_json::to_vec(session)?)?;
    store.set(SESSION_KEY, serde_json::to_value(sealed)?);
    store.save()?;
    Ok(())
}

pub fn clear(app: &tauri::AppHandle) -> Result<(), SessionError> {
    let store = app.store(STORE_FILE)?;
    store.delete(SESSION_KEY);
    store.save()?;
    Ok(())
}

