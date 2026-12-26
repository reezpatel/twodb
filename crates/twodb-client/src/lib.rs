#![doc = include_str!("../README.md")]
mod client;
mod data;
mod database;
mod files;
mod homes;
mod screen;
mod search;
mod secrets;
mod server;
mod sync;
mod tables;
mod vault;
mod workspace;

pub use client::{Client, Pairing, Settings, SignedIn, Timing};
pub use data::{Member, RowAt, Rows, Tx};
pub use db_sync::{Clock, system_clock};
pub use files::{CachedFile, FileVersion, NewFile, Upload, UploadState};
pub use homes::{Home, HomeId, Removal, Removed, Unsent};
pub use screen::{ScreenEdit, ScreenQuery};
pub use search::Search;
pub use secrets::{MemorySecrets, Secrets};
pub use server::Pieces;
pub use sync::{Download, RefusedEdit, State, Waits, Watch};
pub use twodb_contract as contract;
pub use vault::OpenFile;
pub use workspace::Workspace;

use std::sync::{Mutex, MutexGuard};
use twodb_contract::{Error, Result};

/// A panic elsewhere must not stop the whole app: transactions are undone when they are dropped.
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tokio::task::spawn_blocking(f).await.unwrap_or_else(|e| Err(Error::internal(e)))
}
/// Two texts that are not the same length are not the same anyway.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |d, (a, b)| d | (a ^ b)) == 0
}
fn random<const N: usize>() -> Result<[u8; N]> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(Error::internal)?;
    Ok(bytes)
}
