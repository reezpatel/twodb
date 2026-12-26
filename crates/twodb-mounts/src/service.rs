//! Installation-owned mount roots and bounded background work.
//!
//! Only the server process constructs this service. Paths are parsed from its configuration before
//! workspaces/plugins run. A plugin receives names and opaque handles, never the underlying paths.
use crate::{AccessMode, AllowedRoot, ApprovedRoot, DeleteLimits, Mount, RelativePath, Result, ScanCursor, ScanLimits};
use futures_util::future::BoxFuture;
use std::{
    collections::BTreeMap,
    path::PathBuf,
    sync::{Arc, Mutex},
};

/// A root explicitly approved in server configuration, e.g. `media=/srv/twodb/media`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RootConfig {
    pub name: String,
    pub path: PathBuf,
}

pub fn configured_roots(value: &str) -> std::result::Result<Vec<RootConfig>, String> {
    let mut roots = Vec::new();
    for entry in value.split(',').map(str::trim).filter(|entry| !entry.is_empty()) {
        let (name, path) = entry.split_once('=').ok_or_else(|| "Use NAME=/absolute/approved/path for each mount root.".to_owned())?;
        let name = name.trim();
        if !valid_name(name) {
            return Err("Mount root names must be 1–64 lowercase letters, digits or dashes.".into());
        }
        let path = PathBuf::from(path.trim());
        if !path.is_absolute() {
            return Err(format!("The mount root {name:?} must be an absolute path."));
        }
        if roots.iter().any(|root: &RootConfig| root.name == name || root.path == path) {
            return Err("Mount root names and paths must be unique.".into());
        }
        roots.push(RootConfig { name: name.into(), path });
    }
    Ok(roots)
}

fn valid_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 64 && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// Immutable installation configuration plus live registration handles.
#[derive(Clone)]
pub struct Mounts {
    roots: Arc<BTreeMap<String, PathBuf>>,
    handles: Arc<Mutex<BTreeMap<u64, Arc<ApprovedRoot>>>>,
    next: Arc<Mutex<u64>>,
}

impl Mounts {
    pub fn new(roots: Vec<RootConfig>) -> Result<Self, String> {
        let mut configured = BTreeMap::new();
        for root in roots {
            if !valid_name(&root.name) || !root.path.is_absolute() || configured.insert(root.name, root.path).is_some() {
                return Err("Invalid or duplicate configured mount roots.".into());
            }
        }
        Ok(Self { roots: Arc::new(configured), handles: Default::default(), next: Arc::new(Mutex::new(1)) })
    }

    /// Safe labels only; the browser cannot obtain raw configured host paths here.
    pub fn roots(&self) -> Vec<String> {
        self.roots.keys().cloned().collect()
    }

    /// Register a descendant of an explicitly configured root. Only recently-authorized mount
    /// administration calls may reach this through the plugin. An ordinary node request cannot.
    pub fn register(&self, root: &str, descendant: &RelativePath, mode: AccessMode) -> Result<MountHandle> {
        let path =
            self.roots.get(root).ok_or_else(|| crate::Error::new(crate::ErrorCode::InvalidPath, "Choose a configured mount root."))?;
        let approved = AllowedRoot::open(path)?.approve(descendant, mode)?;
        let id = {
            let mut next = self.next.lock().unwrap_or_else(|e| e.into_inner());
            let id = *next;
            *next = next.checked_add(1).ok_or_else(|| crate::Error::new(crate::ErrorCode::LimitExceeded, "No mount handles remain."))?;
            id
        };
        self.handles.lock().unwrap_or_else(|e| e.into_inner()).insert(id, Arc::new(approved));
        Ok(MountHandle { id, mounts: self.clone() })
    }

    fn approved(&self, id: u64) -> Option<Arc<ApprovedRoot>> {
        self.handles.lock().unwrap_or_else(|e| e.into_inner()).get(&id).cloned()
    }

    /// Removes only the process handle, never a host file or TwoDrive index row.
    pub fn unregister(&self, id: u64) {
        self.handles.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
    }
}

#[derive(Clone)]
pub struct MountHandle {
    id: u64,
    mounts: Mounts,
}

impl MountHandle {
    pub fn id(&self) -> u64 {
        self.id
    }
    pub fn mode(&self) -> Result<AccessMode> {
        Ok(self.mounts.approved(self.id).ok_or_else(unregistered)?.mode())
    }

    /// Blocking filesystem work is kept off async worker threads. The opaque approved descriptor is
    /// captured before dispatch; cancelling the future cannot turn an in-flight host mutation into a
    /// safely undone one, so the plugin journals such work as uncertain until its next complete scan.
    pub fn run<T: Send + 'static>(&self, work: impl FnOnce(&Mount) -> Result<T> + Send + 'static) -> BoxFuture<'static, Result<T>> {
        let approved = self.mounts.approved(self.id);
        Box::pin(async move {
            let approved = approved.ok_or_else(unregistered)?;
            tokio::task::spawn_blocking(move || work(&Mount::open(&approved)?))
                .await
                .map_err(|_| crate::Error::new(crate::ErrorCode::Internal, "The mount worker stopped."))?
        })
    }

    /// Returns batches with their continuation cursor. The caller persists only successful entries,
    /// and may prune the index only after `complete` is true. No long SQLite transaction is held.
    pub fn scan(&self, cursor: ScanCursor, limits: ScanLimits) -> BoxFuture<'static, Result<crate::ScanBatch>> {
        self.run(move |mount| mount.scan(cursor, limits))
    }
}

fn unregistered() -> crate::Error {
    crate::Error::new(crate::ErrorCode::NotFound, "This mount is no longer registered.")
}

/// Conservative initial generation/deletion budgets. They are cumulative across batches.
pub fn scan_limits() -> ScanLimits {
    ScanLimits { max_depth: 32, batch_entries: 500, generation_entries: 100_000, generation_directories: 10_000 }
}
pub fn delete_limits() -> DeleteLimits {
    DeleteLimits { entries: 100_000, directories: 10_000 }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_explicit_roots_are_accepted() {
        assert!(configured_roots("").unwrap().is_empty());
        assert_eq!(configured_roots("media=/srv/media,nas=/mnt/nas").unwrap().len(), 2);
        for bad in ["media", "Media=/srv/media", "media=relative", "a=/x,a=/y"] {
            assert!(configured_roots(bad).is_err(), "{bad}");
        }
    }
}
