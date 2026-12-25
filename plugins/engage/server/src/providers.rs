//! Which provider an account has, and the connection to it.
use crate::{Cx, Engage, error, failed};
use async_trait::async_trait;
use engage_api::AccountRow;
use engage_core::provider::{Mail, ProviderError, google::{self, Access, Gmail, GoogleCalendars, GoogleContacts, Scope, Setup, Tokens}, imap::{CheckFailed, Imap, ImapAccount}};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, fmt, sync::{Arc, LazyLock, Mutex, MutexGuard, RwLock}};
use twodb_sdk::{Connector, Error, Id, Result, Secret, Tx, WorkspaceId};

/// Makes the connections. Tests put another one here.
#[async_trait]
pub trait Providers: Send + Sync {
    fn google(&self) -> google::Service {
        google::Service::default()
    }
    fn gmail(&self, access: Access) -> Arc<dyn Mail> {
        Arc::new(Gmail::new(access))
    }
    fn imap(&self, connector: Connector, account: ImapAccount) -> Arc<dyn Mail> {
        Arc::new(Imap::new(connector, account))
    }
    /// Signs in to both servers.
    async fn check(&self, connector: Connector, account: ImapAccount) -> Result<(), CheckFailed> {
        Imap::new(connector, account).check().await
    }
}
/// The real ones.
pub struct Standard;
impl Providers for Standard {}

struct Config {
    providers: Arc<dyn Providers>,
    public_url: String,
    /// With which people sign in to this server.
    google: Option<GoogleKeys>,
}
static CONFIG: LazyLock<RwLock<Config>> = LazyLock::new(|| RwLock::new(Config { providers: Arc::new(Standard), public_url: "http://localhost:4000".into(), google: None }));

/// The address of this server, for the way back from Google. And id and secret of the client at Google with which people
/// sign in to the server: Gmail uses it too, unless a super admin enters another one.
pub fn configure(public_url: &str, google: Option<(String, String)>) {
    let mut config = CONFIG.write().unwrap_or_else(|e| e.into_inner());
    config.public_url = public_url.trim_end_matches('/').into();
    config.google = google.map(|(client_id, secret)| {
        // The same after a restart, another one if something changed.
        let version = Id::derived("engage.google", &format!("{client_id}\n{secret}"));
        GoogleKeys { client_id, secret, version }
    });
}
/// Only for tests: other providers than the real ones, for all servers of this process.
pub fn use_providers(p: impl Providers + 'static) {
    CONFIG.write().unwrap_or_else(|e| e.into_inner()).providers = Arc::new(p);
}
pub(crate) fn providers() -> Arc<dyn Providers> {
    CONFIG.read().unwrap_or_else(|e| e.into_inner()).providers.clone()
}
/// Where Google sends the user back to.
pub(crate) fn back() -> String {
    format!("{}/engage/connected", CONFIG.read().unwrap_or_else(|e| e.into_inner()).public_url)
}

/// How this server is registered at Google. For all workspaces.
#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct GoogleKeys {
    pub client_id: String,
    pub secret: String,
    /// Another one after each change.
    pub version: Id<GoogleKeys>,
}
/// Those a super admin has entered for Engage alone.
pub(crate) async fn own_google_keys(cx: &Cx) -> Result<Option<GoogleKeys>> {
    Ok(cx.server_encrypted_kv().get::<GoogleKeys>("google").await?.map(Secret::into_revealed))
}
pub(crate) fn server_google_keys() -> Option<GoogleKeys> {
    CONFIG.read().unwrap_or_else(|e| e.into_inner()).google.clone()
}
pub(crate) async fn google_keys(cx: &Cx) -> Result<Option<GoogleKeys>> {
    Ok(own_google_keys(cx).await?.or_else(server_google_keys))
}
pub(crate) async fn google_setup(cx: &Cx) -> Result<(Setup, Id<GoogleKeys>)> {
    let keys = google_keys(cx).await?.ok_or_else(|| error("engage.not_set_up", "The super admin has to register this server at Google first."))?;
    Ok((Setup { client_id: keys.client_id, client_secret: keys.secret, back: back(), service: providers().google() }, keys.version))
}

/// What is needed to use an account. In the encrypted store under `account/<id>`.
#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct Keys {
    /// Another one after each sign-in, so that nobody goes on with the old one.
    pub version: Id<Keys>,
    pub way: Way,
}
#[derive(Clone, Serialize, Deserialize)]
pub(crate) enum Way {
    Imap(ImapAccount),
    Google { tokens: Tokens, scopes: Vec<Scope> },
}
impl Keys {
    pub fn new(way: Way) -> Keys {
        Keys { version: Id::new(), way }
    }
}
pub(crate) fn place(id: Id<AccountRow>) -> String {
    format!("account/{id}")
}
pub(crate) fn read_keys(tx: &Tx<Engage>, id: Id<AccountRow>) -> Result<Option<Keys>> {
    Ok(tx.encrypted_kv().get::<Keys>(&place(id))?.map(Secret::into_revealed))
}

/// The connections of an account. They are kept, because they know what the provider refused, and share its limits.
#[derive(Clone)]
pub(crate) struct Live {
    version: String,
    /// New mail, sending, and waiting.
    pub mail: Arc<dyn Mail>,
    /// Old mail, so that it does not hold up the others.
    pub old: Arc<dyn Mail>,
    calendars: Option<GoogleCalendars>,
    contacts: Option<GoogleContacts>,
    google: Option<(Access, Arc<Mutex<Tokens>>)>,
}
impl fmt::Debug for Live {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("Live")
    }
}
static LIVE: LazyLock<Mutex<HashMap<(WorkspaceId, Id<AccountRow>), Live>>> = LazyLock::new(Mutex::default);
fn all() -> MutexGuard<'static, HashMap<(WorkspaceId, Id<AccountRow>), Live>> {
    LIVE.lock().unwrap_or_else(|e| e.into_inner())
}
/// Closes the connections.
pub(crate) fn forget(cx: &Cx, id: Id<AccountRow>) {
    all().remove(&(cx.scope().workspace, id));
}

/// `SignIn` if there is no password or token.
pub(crate) async fn live(cx: &Cx, id: Id<AccountRow>) -> Result<Live, ProviderError> {
    let keys = cx.encrypted_kv().get::<Keys>(&place(id)).await.map_err(failed)?.ok_or(ProviderError::SignIn)?.into_revealed();
    let place = (cx.scope().workspace, id);
    let setup = match &keys.way {
        Way::Google { .. } => Some(google_setup(cx).await.map_err(|e| ProviderError::Refused { why: e.message.into() })?),
        Way::Imap(_) => None,
    };
    let version = format!("{}/{}", keys.version, setup.as_ref().map(|s| s.1.to_string()).unwrap_or_default());
    let mut all = all();
    if let Some(l) = all.get(&place).filter(|l| l.version == version) {
        return Ok(l.clone());
    }
    let p = providers();
    let live = match (keys.way, setup) {
        (Way::Google { tokens, .. }, Some((setup, _))) => {
            let access = Access::new(cx.http(), setup, tokens.clone());
            Live { version, mail: p.gmail(access.clone()), old: p.gmail(access.clone()), calendars: Some(GoogleCalendars::new(access.clone())), contacts: Some(GoogleContacts::new(access.clone())), google: Some((access, Arc::new(Mutex::new(tokens)))) }
        }
        (Way::Imap(a), _) => Live { version, mail: p.imap(cx.connect(), a.clone()), old: p.imap(cx.connect(), a), calendars: None, contacts: None, google: None },
        (Way::Google { .. }, None) => return Err(ProviderError::SignIn),
    };
    all.insert(place, live.clone());
    Ok(live)
}
impl Live {
    pub fn calendars(&self) -> Result<&GoogleCalendars, ProviderError> {
        self.calendars.as_ref().ok_or(ProviderError::NotAllowed)
    }
    pub fn contacts(&self) -> Result<&GoogleContacts, ProviderError> {
        self.contacts.as_ref().ok_or(ProviderError::NotAllowed)
    }
    /// Saves the tokens if Google gave new ones. Not if the user has signed in again or removed the account meanwhile.
    pub async fn save_tokens(&self, cx: &Cx, id: Id<AccountRow>) -> Result<()> {
        let Some((access, last)) = &self.google else { return Ok(()) };
        let new = access.tokens().await;
        let old = last.lock().unwrap_or_else(|e| e.into_inner()).clone();
        if new == old {
            return Ok(());
        }
        let save = new.clone();
        cx.db()
            .tx(move |tx| {
                let Some(mut keys) = read_keys(tx, id)? else { return Ok(()) };
                match &mut keys.way {
                    Way::Google { tokens, .. } if *tokens == old => *tokens = save,
                    _ => return Ok(()),
                }
                tx.encrypted_kv().set(&place(id), &keys)
            })
            .await?;
        *last.lock().unwrap_or_else(|e| e.into_inner()) = new;
        Ok::<_, Error>(())
    }
}
