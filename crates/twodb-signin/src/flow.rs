//! One person who is signing in, from opening the page until the app has its keys. Kept in memory: after
//! a restart they start again.
use crate::{SignInPage, providers::Away};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    hash::Hash,
    sync::{Mutex, MutexGuard},
    time::{Duration, Instant},
};
use twodb_contract::{Error, Id, Result, UserId, WorkspaceId};
use twodb_identity::{Account, DeviceId, Ticket};
use webauthn_rs::prelude::{DiscoverableAuthentication, PasskeyRegistration};

const VALID: Duration = Duration::from_secs(10 * 60);
const CODE_VALID: Duration = Duration::from_secs(60);
/// Anybody can open the page, so they must not fill the memory.
const MOST: usize = 10_000;

/// The app that opened the page.
#[derive(Clone)]
pub struct App {
    pub back: String,
    /// The hash of a secret that only the app knows (PKCE).
    pub challenge: String,
    pub state: String,
    /// Shown to the user, e.g. "Asha's phone".
    pub name: String,
    /// To add workspaces to a device that has some already.
    pub device: Option<DeviceId>,
}

pub struct NewPasskey {
    pub user: UserId,
    pub name: String,
    pub wait: PasskeyRegistration,
}

pub struct Flow {
    pub began: Instant,
    pub app: Option<App>,
    /// To add a way to sign in, not to sign in.
    pub link: bool,
    pub ticket: Ticket,
    pub account: Option<Account>,
    /// The workspace to open first.
    pub open: Option<WorkspaceId>,
    /// Shown once, e.g. what went wrong at the provider.
    pub message: Option<Error>,
    // Each can be answered once.
    pub asked: Option<DiscoverableAuthentication>,
    pub creating: Option<NewPasskey>,
    pub away: Option<Away>,
}

pub struct Done {
    began: Instant,
    pub account: Account,
    pub app: App,
    pub open: Option<WorkspaceId>,
    pub workspaces: Vec<WorkspaceId>,
}

/// 160 random bits.
fn random() -> String {
    Id::<()>::new().to_string() + &Id::<()>::new().to_string()
}
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}
fn make_room<K: Hash + Eq + Clone, V>(all: &mut HashMap<K, V>, began: impl Fn(&V) -> Instant, valid: Duration) {
    all.retain(|_, v| began(v).elapsed() < valid);
    if all.len() >= MOST
        && let Some(oldest) = all.iter().min_by_key(|(_, v)| began(v)).map(|(k, _)| k.clone())
    {
        all.remove(&oldest);
    }
}
pub fn ended() -> Error {
    Error::new("page.ended", "This took too long. Please start again.")
}

impl SignInPage {
    /// Gives back the id for the cookie. `link` is somebody who is signed in to the hub already.
    pub fn begin(&self, app: Option<App>, link: Option<Account>) -> String {
        let id = random();
        let mut all = lock(&self.flows);
        make_room(&mut all, |f| f.began, VALID);
        let flow =
            Flow { began: Instant::now(), app, link: link.is_some(), ticket: Ticket::None, account: link, open: None, message: None, asked: None, creating: None, away: None };
        all.insert(id.clone(), flow);
        id
    }
    pub fn with<T>(&self, id: &str, f: impl FnOnce(&mut Flow) -> T) -> Result<T> {
        lock(&self.flows).get_mut(id).filter(|f| f.began.elapsed() < VALID).map(f).ok_or_else(ended)
    }

    /// Ends the page, and gives back the address that opens the app.
    pub fn finish(&self, id: &str, workspaces: Vec<WorkspaceId>) -> Result<String> {
        let (app, account, open) = self.with(id, |f| (f.app.clone(), f.account.clone(), f.open))?;
        let app = app.ok_or_else(|| Error::new("page.no_app", "This page was not opened by an app."))?;
        let account = account.ok_or_else(|| Error::new("session.ended", "Please sign in first."))?;
        lock(&self.flows).remove(id);
        let mut to = url::Url::parse(&app.back).map_err(Error::internal)?;
        let code = random();
        to.query_pairs_mut().append_pair("code", &code).append_pair("state", &app.state);
        let mut done = lock(&self.done);
        make_room(&mut done, |d| d.began, CODE_VALID);
        done.insert(code, Done { began: Instant::now(), account, app, open, workspaces });
        Ok(to.into())
    }
    /// Ends the page of somebody who signed in without an app.
    pub fn finish_here(&self, id: &str) -> Result<Account> {
        let account = self.with(id, |f| f.account.clone().filter(|_| f.app.is_none() && !f.link))?;
        let account = account.ok_or_else(|| Error::new("session.ended", "Please sign in first."))?;
        lock(&self.flows).remove(id);
        Ok(account)
    }
    /// For the app that knows the secret. A code works once, also if the secret is wrong.
    pub fn redeem(&self, code: &str, verifier: &str) -> Result<Done> {
        let found = lock(&self.done).remove(code).filter(|d| d.began.elapsed() < CODE_VALID);
        let hash = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier));
        found.filter(|d| d.app.challenge == hash).ok_or_else(|| Error::new("code.invalid", "This code is wrong, or has ended."))
    }
}
