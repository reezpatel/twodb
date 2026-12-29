//! Where keys are kept.
use std::{path::Path, sync::Arc};
#[cfg(all(feature = "window", target_os = "android"))]
use tauri::{AppHandle, Runtime};
use twodb_client::Secrets;
#[cfg(not(all(feature = "window", target_os = "android")))]
use twodb_contract::Error;
use twodb_contract::Result;

#[cfg(all(feature = "window", target_os = "android"))]
pub fn of_this_system<R: Runtime>(app: &AppHandle<R>, _: &str, _: &Path) -> Result<Arc<dyn Secrets>> {
    Ok(Arc::new(crate::window::phone::Keystore::new(app)))
}
#[cfg(not(all(feature = "window", target_os = "android")))]
pub fn of_this_system(service: &str, folder: &Path) -> Result<Arc<dyn Secrets>> {
    #[cfg(target_os = "android")]
    return Err(Error::new("phone.unavailable", "The Android Keystore needs the running app window."));
    #[cfg(target_os = "macos")]
    return Ok(Arc::new(keychain::Keychain { service: service.into(), _folder: folder.into() }));
    #[cfg(target_os = "linux")]
    {
        let _ = service;
        Ok(Arc::new(files::Files::open(&folder.join("secrets"))?))
    }
}

#[cfg(target_os = "macos")]
mod keychain {
    use super::*;
    use security_framework::passwords::{delete_generic_password, get_generic_password, set_generic_password};

    /// `errSecItemNotFound`. Everything else, such as a locked keychain, must not look as if there was nothing: without its key,
    /// a copy is downloaded again and what was not sent is lost.
    const MISSING: i32 = -25300;

    pub struct Keychain {
        pub service: String,
        pub _folder: std::path::PathBuf,
    }
    impl Secrets for Keychain {
        fn get(&self, name: &str) -> Result<Option<String>> {
            match get_generic_password(&self.service, name) {
                Ok(v) => String::from_utf8(v).map(Some).map_err(Error::internal),
                Err(e) if e.code() == MISSING => Ok(None),
                Err(e) => Err(locked(e)),
            }
        }
        fn set(&self, name: &str, value: &str) -> Result<()> {
            set_generic_password(&self.service, name, value.as_bytes()).map_err(locked)
        }
        fn delete(&self, name: &str) -> Result<()> {
            match delete_generic_password(&self.service, name) {
                Err(e) if e.code() != MISSING => Err(locked(e)),
                _ => Ok(()),
            }
        }
    }
    fn locked(e: security_framework::base::Error) -> Error {
        Error {
            detail: Some(e.to_string()),
            ..Error::new("keychain", "The keychain of this Mac cannot be used. Unlock it, allow this app to use it, and try again.")
        }
    }
}

#[cfg(target_os = "linux")]
mod files {
    use super::*;
    use std::{
        fs,
        io::{ErrorKind, Write},
        os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt},
        path::PathBuf,
    };

    pub struct Files(PathBuf);
    impl Files {
        pub fn open(folder: &Path) -> Result<Files> {
            fs::DirBuilder::new().recursive(true).mode(0o700).create(folder).map_err(Error::internal)?;
            fs::set_permissions(folder, fs::Permissions::from_mode(0o700)).map_err(Error::internal)?;
            Ok(Files(folder.into()))
        }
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
            // Two may write at the same time.
            let new = self.0.join(format!(".{}", twodb_contract::Id::<()>::new()));
            let write = || {
                fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&new)?.write_all(value.as_bytes())?;
                fs::rename(&new, self.path(name))
            };
            write().map_err(Error::internal)
        }
        fn delete(&self, name: &str) -> Result<()> {
            match fs::remove_file(self.path(name)) {
                Err(e) if e.kind() != ErrorKind::NotFound => Err(Error::internal(e)),
                _ => Ok(()),
            }
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn only_for_this_user() {
            let dir = tempfile::tempdir().unwrap();
            fs::create_dir(dir.path().join("secrets")).unwrap();
            let s = of_this_system("io.twodb.test", dir.path()).unwrap();
            assert_eq!(s.get("a").unwrap(), None);
            s.set("a", "one").unwrap();
            s.set("a", "two").unwrap();
            s.set("b/../c", "three").unwrap();
            assert_eq!((s.get("a").unwrap().as_deref(), s.get("b/../c").unwrap().as_deref()), (Some("two"), Some("three")));
            let mode = |p: PathBuf| fs::metadata(p).unwrap().permissions().mode() & 0o777;
            let folder = dir.path().join("secrets");
            assert_eq!((mode(folder.clone()), mode(folder.join("a"))), (0o700, 0o600));
            assert_eq!(fs::read_dir(&folder).unwrap().count(), 2, "nothing is left over");
            s.delete("a").unwrap();
            s.delete("a").unwrap();
            assert_eq!(s.get("a").unwrap(), None);
            // What cannot be read is not the same as nothing.
            fs::create_dir(folder.join("d")).unwrap();
            assert!(s.get("d").is_err());
        }
    }
}
