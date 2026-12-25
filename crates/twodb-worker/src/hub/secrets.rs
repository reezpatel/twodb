//! Keys in files that only this user can read. A server has no keychain, and agents run as the same user anyway: that is why the key
//! of a worker is limited.
use serde::{Serialize, de::DeserializeOwned};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, DirBuilder, File, OpenOptions},
    io::{self, Write},
    os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt},
    path::{Path, PathBuf},
};
use twodb_client::{Secrets, contract::{Error, Result}};

pub struct FileSecrets(PathBuf);

pub fn private_folder(path: &Path) -> io::Result<()> {
    DirBuilder::new().recursive(true).mode(0o700).create(path)?;
    fs::set_permissions(path, fs::Permissions::from_mode(0o700))
}
/// All of it or nothing, also if the power goes.
pub fn write_file(path: &Path, bytes: &[u8], mode: u32) -> io::Result<()> {
    let dir = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    let new = dir.join(format!(".new-{}", twodb_client::contract::Id::<()>::new()));
    let done = (|| {
        let mut f = OpenOptions::new().write(true).create_new(true).mode(mode).open(&new)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        fs::rename(&new, path)?;
        File::open(dir)?.sync_all()
    })();
    if done.is_err() {
        let _ = fs::remove_file(&new);
    }
    done
}

impl FileSecrets {
    pub fn new(folder: PathBuf) -> Result<Self> {
        private_folder(&folder).map_err(Error::internal)?;
        Ok(FileSecrets(folder))
    }
    /// What is before the last `/` stays readable, to find those that belong together.
    fn path(&self, name: &str) -> PathBuf {
        let group = name.rsplit_once('/').map_or("", |n| n.0);
        let hash: String = Sha256::digest(name).iter().take(16).map(|b| format!("{b:02x}")).collect();
        self.0.join(format!("{}-{hash}", group.replace(|c: char| !c.is_ascii_alphanumeric(), "_")))
    }
    pub fn read<T: DeserializeOwned>(&self, name: &str) -> Option<T> {
        serde_json::from_str(&self.get(name).ok()??).ok()
    }
    pub fn write(&self, name: &str, value: &impl Serialize) {
        let done = serde_json::to_string(value).map_err(Error::internal).and_then(|v| self.set(name, &v));
        if let Err(e) = done {
            tracing::warn!("a secret was not saved: {}", e.detail.unwrap_or_default());
        }
    }
    /// All of a group, e.g. `mcp/`.
    pub fn forget(&self, group: &str) {
        let start = format!("{}-", group.trim_end_matches('/'));
        for f in fs::read_dir(&self.0).into_iter().flatten().flatten() {
            if f.file_name().to_string_lossy().starts_with(&start) {
                let _ = fs::remove_file(f.path());
            }
        }
    }
}
impl Secrets for FileSecrets {
    fn get(&self, name: &str) -> Result<Option<String>> {
        match fs::read_to_string(self.path(name)) {
            Ok(v) => Ok(Some(v)),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(Error::internal(e)),
        }
    }
    fn set(&self, name: &str, value: &str) -> Result<()> {
        write_file(&self.path(name), value.as_bytes(), 0o600).map_err(Error::internal)
    }
    fn delete(&self, name: &str) -> Result<()> {
        match fs::remove_file(self.path(name)) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(Error::internal(e)),
            _ => Ok(()),
        }
    }
}
