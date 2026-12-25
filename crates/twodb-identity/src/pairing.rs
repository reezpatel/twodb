//! A new device shows a code, and an app that is signed in lets it in.
use crate::{
    Access, Identity,
    NewKey,
    db::{MINUTE, lock},
    invites::by_member,
    keys::{Draft, Limits, insert},
    people::clean_name,
    secret,
};
use twodb_contract::{Error, Id, Result, UserId, WorkspaceId};

const VALID: i64 = 10 * MINUTE;
/// Anybody can start one, so they must not fill the memory.
const MOST: usize = 1000;

/// Forgotten at a restart; the device then starts again.
pub(crate) struct Pair {
    code: String,
    secret: Vec<u8>,
    name: String,
    expires: i64,
    approved: Option<(UserId, WorkspaceId)>,
    limits: Option<Limits>,
}

pub struct NewPairing {
    /// For the person to type in or scan: `7K2M-X9QD`.
    pub code: String,
    /// For the device itself, to ask for its key. It must not show this one.
    pub secret: String,
    /// In milliseconds since 1970.
    pub expires: i64,
}

fn unknown() -> Error {
    Error::new("pairing.invalid", "This code is wrong, or has ended.")
}

impl Identity {
    /// Called by the new device. `name` is what the person sees before allowing it.
    pub fn start_pairing(&self, name: &str) -> NewPairing {
        self.start_limited_pairing(name, None)
    }
    /// For a device that wants a key with limits. It asks for them itself, as it can only get less that way.
    pub fn start_limited_pairing(&self, name: &str, limits: Option<Limits>) -> NewPairing {
        let new = NewPairing { code: secret::short_code(), secret: secret::long(), expires: self.now() + VALID };
        let mut pairs = lock(&self.0.pairs);
        pairs.retain(|p| p.expires > self.now());
        if pairs.len() >= MOST {
            pairs.remove(0);
        }
        pairs.push(Pair { code: secret::read_code(&new.code), secret: secret::hash(&new.secret), name: clean_name(name), expires: new.expires, approved: None, limits });
        new
    }

    /// The name of the device that shows this code. Ask the user before `approve_pairing`: somebody
    /// else may have talked them into typing in a code.
    pub async fn preview_pairing(&self, by: &Access, code: &str) -> Result<String> {
        self.pairing(by, code, |p| p.name.clone()).await
    }
    /// The device gets a key for the user and the workspace of `by`.
    pub async fn approve_pairing(&self, by: &Access, code: &str) -> Result<()> {
        let to = (by.person()?, by.workspace());
        self.pairing(by, code, |p| p.approved = Some(to)).await
    }
    async fn pairing<T>(&self, by: &Access, code: &str, f: impl FnOnce(&mut Pair) -> T) -> Result<T> {
        let (user, workspace, now) = (by.person()?, by.workspace(), self.now());
        self.tx(move |c, _| by_member(c, user, workspace)).await?;
        let code = secret::read_code(code);
        let mut pairs = lock(&self.0.pairs);
        pairs.iter_mut().find(|p| p.code == code && p.expires > now && p.approved.is_none()).map(f).ok_or_else(unknown)
    }

    /// Called by the new device every few seconds. `None` while nobody has allowed it.
    pub async fn finish_pairing(&self, secret: &str) -> Result<Option<NewKey>> {
        let (hash, now) = (secret::hash(secret), self.now());
        let (name, limits, (user, workspace)) = {
            let mut pairs = lock(&self.0.pairs);
            let i = pairs.iter().position(|p| secret::same(&p.secret, &hash) && p.expires > now).ok_or_else(unknown)?;
            let Some(to) = pairs[i].approved else { return Ok(None) };
            let p = pairs.remove(i);
            (p.name, p.limits, to)
        };
        self.tx(move |c, now| insert(c, now, &Draft { user, workspace, device: Some(Id::new()), name, expires: None, limits })).await.map(Some)
    }
}
