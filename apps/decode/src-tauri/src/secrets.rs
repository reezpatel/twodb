//! Where keys are kept.
use decode_client::Secrets;
use std::{path::Path, sync::Arc};
use tauri::{AppHandle, Runtime};
#[cfg_attr(target_os = "android", allow(unused_imports))]
use twodb_contract::{Error, Result};

#[cfg(target_os = "android")]
pub fn of_this_system<R: Runtime>(app: &AppHandle<R>, _: &Path) -> Result<Arc<dyn Secrets>> {
    Ok(Arc::new(crate::phone::Keystore::new(app)))
}

#[cfg(target_os = "macos")]
pub fn of_this_system<R: Runtime>(_: &AppHandle<R>, _: &Path) -> Result<Arc<dyn Secrets>> {
    Ok(Arc::new(Keychain))
}
#[cfg(target_os = "macos")]
struct Keychain;
#[cfg(target_os = "macos")]
mod keychain {
    use super::*;
    use security_framework::passwords::{delete_generic_password, get_generic_password, set_generic_password};

    const SERVICE: &str = "io.twodb.decode";
    /// `errSecItemNotFound`. Everything else, such as a locked keychain, must not look as if there was nothing.
    const MISSING: i32 = -25300;
    impl Secrets for Keychain {
        fn get(&self, name: &str) -> Result<Option<String>> {
            match get_generic_password(SERVICE, name) {
                Ok(v) => String::from_utf8(v).map(Some).map_err(Error::internal),
                Err(e) if e.code() == MISSING => Ok(None),
                Err(e) => Err(Error::internal(e)),
            }
        }
        fn set(&self, name: &str, value: &str) -> Result<()> {
            set_generic_password(SERVICE, name, value.as_bytes()).map_err(Error::internal)
        }
        fn delete(&self, name: &str) -> Result<()> {
            match delete_generic_password(SERVICE, name) {
                Err(e) if e.code() != MISSING => Err(Error::internal(e)),
                _ => Ok(()),
            }
        }
    }
}

/// For working on the app on Linux: files that only this user can read.
#[cfg(target_os = "linux")]
pub fn of_this_system<R: Runtime>(_: &AppHandle<R>, folder: &Path) -> Result<Arc<dyn Secrets>> {
    use std::os::unix::fs::DirBuilderExt;
    let folder = folder.join("secrets");
    std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&folder).map_err(Error::internal)?;
    Ok(Arc::new(files::Files(folder)))
}
#[cfg(target_os = "linux")]
mod files {
    use super::*;
    use std::{fs, io::ErrorKind, path::PathBuf};

    pub struct Files(pub PathBuf);
    impl Files {
        fn path(&self, name: &str) -> PathBuf {
            self.0.join(name.replace('/', "_"))
        }
    }
    impl Secrets for Files {
        fn get(&self, name: &str) -> Result<Option<String>> {
            match fs::read_to_string(self.path(name)) {
                Ok(t) => Ok(Some(t)),
                Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
                Err(e) => Err(Error::internal(e)),
            }
        }
        fn set(&self, name: &str, value: &str) -> Result<()> {
            let new = self.0.join(".new");
            fs::write(&new, value).and_then(|_| fs::rename(new, self.path(name))).map_err(Error::internal)
        }
        fn delete(&self, name: &str) -> Result<()> {
            match fs::remove_file(self.path(name)) {
                Err(e) if e.kind() != ErrorKind::NotFound => Err(Error::internal(e)),
                _ => Ok(()),
            }
        }
    }
}
