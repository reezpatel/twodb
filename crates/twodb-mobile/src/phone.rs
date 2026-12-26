//! The whole app: signing in and out, and its workspaces.
use crate::{AppParts, PhoneKeys, Result, error::wrong, runtime::{blocking, finish, inside, look_up_classes, run}, secrets::FromPhone, workspace::PhoneWorkspace};
use std::{collections::HashMap, sync::{Arc, Mutex, MutexGuard}};
use twodb_client::{Client, Home, HomeId, Pairing, Removal, Settings};

/// How an app opens.
#[derive(Debug, Clone, uniffi::Record)]
pub struct PhoneSettings {
    /// Only for this app, and not in a backup. Everything is in it.
    pub folder: String,
    /// The address with which the browser comes back, such as `twodb-cord://signed-in`.
    pub app_link: String,
    /// How many bytes of opened files may stay on the phone, for each workspace. 0: as usual.
    pub keep_files: u64,
}
/// A workspace on this phone.
#[derive(Debug, Clone, uniffi::Record)]
pub struct HomeInfo {
    pub id: String,
    pub server: String,
    pub user: String,
    pub workspace: String,
}
#[derive(Debug, Clone, uniffi::Record)]
pub struct SignedInHomes {
    pub name: String,
    pub homes: Vec<String>,
    /// The one to show first.
    pub open: Option<String>,
}
/// A workspace that was deleted from this phone without the user asking for it.
#[derive(Debug, Clone, uniffi::Record)]
pub struct RemovedHome {
    pub home: HomeInfo,
    /// `access_removed` or `away_too_long`
    pub why: String,
    /// Something was not sent and is lost.
    pub lost: bool,
}
fn info(h: &Home) -> HomeInfo {
    HomeInfo { id: h.id.to_string(), server: h.server.clone(), user: h.user.to_string(), workspace: h.workspace.to_string() }
}
pub(crate) fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}
fn home_id(id: &str) -> Result<HomeId> {
    id.parse().map_err(wrong)
}

/// All workspaces of the app on this phone. There must be only one at a time.
#[derive(uniffi::Object)]
pub struct Phone {
    client: Client,
    app: Arc<dyn AppParts>,
    open: Arc<Mutex<HashMap<HomeId, Arc<PhoneWorkspace>>>>,
}

fn settings(app: &dyn AppParts, s: PhoneSettings, keys: Arc<PhoneKeys>) -> Settings {
    let mut all = app.settings(Settings::new(s.folder, Arc::new(FromPhone(keys.0.clone())), s.app_link));
    if s.keep_files > 0 {
        all.keep_files = s.keep_files;
    }
    all
}

impl Phone {
    /// The library of an app exports a function that calls this with its own parts.
    pub async fn start(app: impl AppParts, s: PhoneSettings, keys: Arc<PhoneKeys>) -> Result<Arc<Phone>> {
        look_up_classes().await;
        keys.look_up();
        let app: Arc<dyn AppParts> = Arc::new(app);
        finish(async move {
            let client = Client::open(settings(&*app, s, keys)).await?;
            // Until the first screen is there. Otherwise a start in the background would look like somebody using it.
            client.set_in_front(false);
            Ok(Arc::new(Phone { client, app, open: Arc::default() }))
        })
        .await
    }
}

#[uniffi::export]
impl Phone {
    pub fn homes(&self) -> Vec<HomeInfo> {
        self.client.homes().iter().map(info).collect()
    }
    /// The same one each time.
    pub async fn workspace(&self, home: String) -> Result<Arc<PhoneWorkspace>> {
        let id = home_id(&home)?;
        if let Some(w) = lock(&self.open).get(&id).filter(|w| !w.is_gone()) {
            return Ok(w.clone());
        }
        let (client, app, open) = (self.client.clone(), self.app.clone(), self.open.clone());
        run(async move {
            let w = client.workspace(id).await?;
            let mut open = lock(&open);
            // Another call may have been faster. Opened twice, its background work would run twice.
            if let Some(w) = open.get(&id).filter(|w| !w.is_gone()) {
                return Ok(w.clone());
            }
            let new = Arc::new(PhoneWorkspace::new(info(w.home()), w.clone(), app.open(w)));
            open.insert(id, new.clone());
            Ok(new)
        })
        .await
    }

    /// Gives the address to open in the browser. `server` is what the user typed.
    pub async fn start_sign_in(&self, server: String, device_name: String) -> Result<String> {
        let c = self.client.clone();
        run(async move { Ok(c.start_sign_in(&server, &device_name).await?) }).await
    }
    /// With the link that has opened the app. `sign_in.ended` if it is too old.
    pub async fn finish_sign_in(&self, link: String) -> Result<SignedInHomes> {
        let c = self.client.clone();
        finish(async move {
            let s = c.finish_sign_in(&link).await?;
            Ok(SignedInHomes { name: s.name, homes: s.homes.iter().map(|h| h.to_string()).collect(), open: s.open.map(|h| h.to_string()) })
        })
        .await
    }
    /// Without a browser: gives a code that the user enters on a device that is signed in.
    pub async fn start_pairing(&self, server: String, device_name: String) -> Result<Arc<PhonePairing>> {
        let c = self.client.clone();
        run(async move {
            let p = c.start_pairing(&server, &device_name).await?;
            Ok(Arc::new(PhonePairing { client: c, pairing: Arc::new(p) }))
        })
        .await
    }

    /// Deletes a workspace from this phone. `workspace.unsent` if something would be lost: ask the user first. False if the
    /// server could not be told.
    pub async fn sign_out(&self, home: String, lose_unsent: bool) -> Result<bool> {
        let (c, open, id) = (self.client.clone(), self.open.clone(), home_id(&home)?);
        finish(async move {
            let told = c.sign_out(id, lose_unsent).await?;
            lock(&open).remove(&id);
            Ok(told)
        })
        .await
    }
    /// Waits until a workspace is deleted because the access was taken away, or the server was not reached for 30 days. It is
    /// remembered over a restart until this has given it.
    pub async fn next_removed(&self) -> Result<RemovedHome> {
        let (c, open) = (self.client.clone(), self.open.clone());
        run(async move {
            let r = c.next_removed().await;
            lock(&open).remove(&r.home.id);
            let why = match r.why {
                Removal::SignedOut => "signed_out",
                Removal::AccessRemoved => "access_removed",
                Removal::AwayTooLong => "away_too_long",
            };
            Ok(RemovedHome { home: info(&r.home), why: why.into(), lost: r.unsent.any() })
        })
        .await
    }

    /// Whether the user sees the app.
    pub fn set_in_front(&self, yes: bool) {
        inside(|| self.client.set_in_front(yes));
    }
    /// There is a network again, or another one.
    pub fn network_changed(&self) {
        inside(|| self.client.network_changed());
    }
    /// Stops everything, for tests. Afterwards nothing of it can be used.
    pub async fn close_all(&self) -> Result<()> {
        let c = self.client.clone();
        lock(&self.open).clear();
        blocking(move || {
            c.close();
            Ok(())
        })
        .await
    }
}

/// A sign-in that waits for somebody to allow it.
#[derive(uniffi::Object)]
pub struct PhonePairing {
    client: Client,
    pairing: Arc<Pairing>,
}
#[uniffi::export]
impl PhonePairing {
    pub fn code(&self) -> String {
        self.pairing.code.clone()
    }
    /// In milliseconds since 1970.
    pub fn expires(&self) -> i64 {
        self.pairing.expires
    }
    /// Every few seconds. Nothing until somebody has allowed it, then the id of the workspace. `pairing.invalid` when it is too
    /// late.
    pub async fn look(&self) -> Result<Option<String>> {
        let (c, p) = (self.client.clone(), self.pairing.clone());
        finish(async move { Ok(c.finish_pairing(&p).await?.map(|h| h.to_string())) }).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{OpenedApp, SecretError, SecretStore};
    use twodb_client::Workspace;

    struct NoKeys;
    impl SecretStore for NoKeys {
        fn get(&self, _: String) -> Result<Option<String>, SecretError> { Ok(None) }
        fn set(&self, _: String, _: String) -> Result<(), SecretError> { Ok(()) }
        fn delete(&self, _: String) -> Result<(), SecretError> { Ok(()) }
    }
    struct App;
    impl AppParts for App {
        fn settings(&self, s: Settings) -> Settings { s }
        fn open(&self, _: Workspace) -> Box<dyn OpenedApp> { unreachable!("nothing is opened here") }
    }
    #[test]
    fn how_much_stays_on_the_phone() {
        let of = |keep_files| settings(&App, PhoneSettings { folder: "/x".into(), app_link: "a://b".into(), keep_files }, PhoneKeys::new(Box::new(NoKeys))).keep_files;
        assert_eq!(of(5_000_000), 5_000_000);
        assert!(of(0) > 0, "as usual");
        assert_ne!(of(0), of(5_000_000));
    }
}
