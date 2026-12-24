//! Users: signing in, their logins, and the super admin.
use crate::{
    AuditEntry, Identity,
    db::{MINUTE, all, audit, id, lock, one, run},
    secret,
};
use rusqlite::{Connection, Row, params};
use twodb_contract::{Error, Id, Result, UserId, WorkspaceId};

const SESSION: i64 = 10 * MINUTE;

/// What a login provider said about somebody. Everything in it must have been verified.
#[derive(Debug, Clone)]
pub struct Login {
    /// E.g. `https://accounts.google.com`.
    pub provider: String,
    /// The fixed id of the person at the provider. Not the email address, which can change hands.
    pub subject: String,
    pub name: String,
    /// Only if the provider says that it belongs to this person.
    pub verified_email: Option<String>,
    /// Only for passkeys.
    pub passkey: Option<Passkey>,
}
/// Everything needed to check a passkey. It holds no secret.
#[derive(Debug, Clone)]
pub struct Passkey {
    pub data: String,
    /// The id stored in the passkey. A new account gets the same one.
    pub user: UserId,
}
/// The `provider` of passkeys. The `subject` is the id of the passkey.
pub const PASSKEY: &str = "passkey";

/// What lets somebody create an account who otherwise may not.
#[derive(Debug, Clone, Default)]
pub enum Ticket {
    #[default]
    None,
    Setup(String),
    /// Also makes them a member of the workspace. Works for existing users as well.
    Invite(String),
}

/// Somebody who has just shown who they are. Only this crate can make one. It lasts for 10 minutes as
/// a session, and gives access to the account and the server, but not to the data of a workspace.
#[derive(Debug, Clone)]
pub struct Account {
    pub(crate) user: UserId,
}
impl Account {
    pub fn user(&self) -> UserId {
        self.user
    }
}

#[derive(Debug, Clone)]
pub struct SignIn {
    pub account: Account,
    pub is_new: bool,
    /// The one to show first: that of the invite, or the user's default.
    pub open: WorkspaceId,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UserInfo {
    pub id: UserId,
    pub name: String,
    pub email: Option<String>,
    /// In milliseconds since 1970.
    pub created: i64,
    pub super_admin: bool,
    pub disabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoginInfo {
    pub provider: String,
    pub subject: String,
    pub email: Option<String>,
    /// In milliseconds since 1970.
    pub created: i64,
}

const USER: &str = "SELECT id, name, email, created, super_admin, disabled FROM user";
fn read_user(r: &Row) -> rusqlite::Result<UserInfo> {
    Ok(UserInfo { id: id(r, 0)?, name: r.get(1)?, email: r.get(2)?, created: r.get(3)?, super_admin: r.get(4)?, disabled: r.get(5)? })
}

/// Also refuses users who were disabled in the meantime.
pub(crate) fn active(c: &Connection, user: UserId) -> Result<UserInfo> {
    let found = one(c, &format!("{USER} WHERE id = ?1"), [user.to_string()], read_user)?;
    let found = found.ok_or_else(|| Error::new("user.not_found", "There is no such user."))?;
    if found.disabled { Err(Error::new("user.disabled", "This account is disabled.")) } else { Ok(found) }
}
pub(crate) fn need_super_admin(c: &Connection, by: &Account) -> Result<()> {
    if active(c, by.user)?.super_admin { Ok(()) } else { Err(Error::new("forbidden", "Only a super admin can do this.")) }
}
/// Otherwise nobody could repair the server.
fn need_other_super_admin(c: &Connection, than: UserId) -> Result<()> {
    let q = "SELECT 1 FROM user WHERE super_admin AND NOT disabled AND id <> ?1 LIMIT 1";
    one(c, q, [than.to_string()], |_| Ok(()))?.ok_or_else(|| Error::new("last_super_admin", "The server needs at least one super admin."))
}

pub(crate) fn clean_name(name: &str) -> String {
    let one_line: String = name.chars().filter(|c| !c.is_control()).collect();
    let short: String = one_line.trim().chars().take(80).collect();
    if short.trim().is_empty() { "New user".into() } else { short.trim().into() }
}
fn insert_login(c: &Connection, now: i64, user: UserId, l: &Login) -> Result<()> {
    let q = "INSERT INTO login(provider, subject, user, email, passkey, created) VALUES(?1, ?2, ?3, ?4, ?5, ?6)";
    let passkey = l.passkey.as_ref().map(|p| &p.data);
    run(c, q, params![l.provider, l.subject, user.to_string(), l.verified_email, passkey, now]).map(|_| ())
}
fn login_user(c: &Connection, l: &Login) -> Result<Option<UserId>> {
    one(c, "SELECT user FROM login WHERE provider = ?1 AND subject = ?2", (&l.provider, &l.subject), |r| id(r, 0))
}

pub(crate) fn session_ended() -> Error {
    Error::new("session.ended", "Please sign in again.")
}

impl Identity {
    /// Whether it would be the first user. An error if an account may not be created.
    fn may_sign_up(&self, c: &Connection, now: i64, login: &Login, ticket: &Ticket) -> Result<bool> {
        if login.provider == PASSKEY && login.passkey.is_none() {
            return Err(Error::new("passkey.unknown", "This passkey is not known here.")); // just removed
        }
        if one(c, "SELECT 1 FROM user LIMIT 1", [], |_| Ok(()))?.is_none() {
            let wanted = self.0.setup.as_deref().map(secret::code_hash);
            return match (ticket, wanted) {
                (Ticket::Setup(code), Some(wanted)) if secret::same(&secret::code_hash(code), &wanted) => Ok(true),
                (Ticket::Setup(_), _) => Err(Error::new("setup.wrong_code", "This is not the setup code.")),
                _ => Err(Error::new("setup.needed", "This server is new. The first user needs the setup code.")),
            };
        }
        let email = login.verified_email.as_deref();
        if one(c, "SELECT 1 FROM user WHERE email = ?1", [email], |_| Ok(()))?.is_some() {
            let e = "There is an account with this email address. Sign in as before, then add this login in the settings.";
            return Err(Error::new("login.email_in_use", e));
        }
        if let Ticket::Invite(code) = ticket {
            crate::invites::usable(c, now, &secret::code_hash(code))?;
        } else if !self.0.registration.allows(email) {
            return Err(Error::new("registration.closed", "You need an invite to create an account on this server."));
        }
        Ok(false)
    }
    /// Asks in advance, before somebody makes a passkey that would be of no use.
    pub async fn check_sign_up(&self, login: Login, ticket: Ticket) -> Result<()> {
        let me = self.clone();
        self.tx(move |c, now| me.may_sign_up(c, now, &login, &ticket).map(|_| ())).await
    }

    /// The user who has this passkey, and what is needed to check it.
    pub async fn passkey(&self, subject: &str) -> Result<Option<(UserId, String)>> {
        let subject = subject.to_string();
        self.tx(move |c, _| one(c, "SELECT user, passkey FROM login WHERE provider = ?1 AND subject = ?2", (PASSKEY, subject), |r| Ok((id(r, 0)?, r.get(1)?)))).await
    }
    /// Its counter changes with each use.
    pub async fn update_passkey(&self, subject: &str, data: String) -> Result<()> {
        let subject = subject.to_string();
        self.tx(move |c, _| run(c, "UPDATE login SET passkey = ?3 WHERE provider = ?1 AND subject = ?2", (PASSKEY, subject, data)).map(|_| ())).await
    }

    /// Signs somebody in, and creates the account if that is allowed.
    pub async fn sign_in(&self, mut login: Login, ticket: Ticket) -> Result<SignIn> {
        login.verified_email = login.verified_email.map(|e| e.trim().to_lowercase()).filter(|e| !e.is_empty());
        self.change(|me| async move {
            let inner = me.clone();
            let invite = match &ticket {
                Ticket::Invite(code) => Some(secret::code_hash(code)),
                _ => None,
            };
            let (user, is_new) = me
                .tx(move |c, now| {
                    if let Some(user) = login_user(c, &login)? {
                        active(c, user)?;
                        audit(c, now, Some(user), "user.signed_in", &login.provider)?;
                        return Ok((user, false));
                    }
                    let first = inner.may_sign_up(c, now, &login, &ticket)?;
                    let user = login.passkey.as_ref().map_or_else(Id::new, |p| p.user);
                    let q = "INSERT INTO user(id, name, email, created, super_admin) VALUES(?1, ?2, ?3, ?4, ?5)";
                    run(c, q, params![user.to_string(), clean_name(&login.name), login.verified_email, now, first])?;
                    insert_login(c, now, user, &login)?;
                    audit(c, now, Some(user), "user.created", user)?;
                    Ok((user, true))
                })
                .await?;
            if is_new {
                me.tell_users().await?;
            }
            // Also makes up for it if the server stopped right here the last time.
            let home = me.need_home(user).await?;
            let open = match invite {
                None => home,
                Some(hash) => match me.join(user, hash).await {
                    // The account is there already, so do not pretend otherwise.
                    Err(e) if is_new => {
                        tracing::warn!(%user, "a new user could not join: {e}");
                        home
                    }
                    joined => joined?,
                },
            };
            Ok(SignIn { account: Account { user }, is_new, open })
        })
        .await
    }

    /// For the 10 minutes after signing in. The app must keep the token in memory only.
    pub fn start_session(&self, account: &Account) -> String {
        let token = secret::long();
        lock(&self.0.sessions).insert(secret::hash(&token), (account.user, self.now() + SESSION));
        token
    }
    pub async fn session(&self, token: &str) -> Result<Account> {
        let found = lock(&self.0.sessions).get(&secret::hash(token)).copied().filter(|s| s.1 > self.now());
        let (user, _) = found.ok_or_else(session_ended)?;
        self.tx(move |c, _| active(c, user)).await?;
        Ok(Account { user })
    }
    pub fn end_session(&self, token: &str) {
        lock(&self.0.sessions).remove(&secret::hash(token));
    }

    pub async fn user(&self, user: UserId) -> Result<UserInfo> {
        self.tx(move |c, _| active(c, user)).await
    }
    pub async fn rename_user(&self, account: &Account, name: &str) -> Result<()> {
        let (user, name) = (account.user, clean_name(name));
        self.tx(move |c, _| {
            active(c, user)?;
            run(c, "UPDATE user SET name = ?2 WHERE id = ?1", (user.to_string(), name)).map(|_| ())
        })
        .await?;
        self.tell_users().await
    }

    /// Another way for the same user to sign in.
    pub async fn link_login(&self, account: &Account, login: Login) -> Result<()> {
        let user = account.user;
        self.tx(move |c, now| {
            active(c, user)?;
            match login_user(c, &login)? {
                Some(other) if other == user => Ok(()),
                Some(_) => Err(Error::new("login.taken", "This login belongs to another account.")),
                None => {
                    insert_login(c, now, user, &login)?;
                    audit(c, now, Some(user), "login.added", &login.provider)
                }
            }
        })
        .await
    }
    pub async fn unlink_login(&self, account: &Account, provider: &str, subject: &str) -> Result<()> {
        let (user, provider, subject) = (account.user, provider.to_string(), subject.to_string());
        self.tx(move |c, now| {
            active(c, user)?;
            let q = "DELETE FROM login WHERE user = ?1 AND provider = ?2 AND subject = ?3";
            if run(c, q, (user.to_string(), &provider, &subject))? == 0 {
                return Err(Error::new("login.not_found", "There is no such login."));
            }
            if one(c, "SELECT 1 FROM login WHERE user = ?1 LIMIT 1", [user.to_string()], |_| Ok(()))?.is_none() {
                return Err(Error::new("login.last", "This is the only way to sign in. Add another one first."));
            }
            audit(c, now, Some(user), "login.removed", provider)
        })
        .await
    }
    pub async fn logins(&self, account: &Account) -> Result<Vec<LoginInfo>> {
        let user = account.user;
        self.tx(move |c, _| {
            let read = |r: &Row| Ok(LoginInfo { provider: r.get(0)?, subject: r.get(1)?, email: r.get(2)?, created: r.get(3)? });
            all(c, "SELECT provider, subject, email, created FROM login WHERE user = ?1 ORDER BY created, provider", [user.to_string()], read)
        })
        .await
    }

    /// From here on only for super admins.
    pub async fn users(&self, by: &Account) -> Result<Vec<UserInfo>> {
        let by = by.clone();
        self.tx(move |c, _| {
            need_super_admin(c, &by)?;
            all(c, &format!("{USER} ORDER BY id"), [], read_user)
        })
        .await
    }
    pub async fn set_super_admin(&self, by: &Account, user: UserId, yes: bool) -> Result<()> {
        let by = by.clone();
        self.tx(move |c, now| {
            need_super_admin(c, &by)?;
            if yes { active(c, user).map(|_| ())? } else { need_other_super_admin(c, user)? }
            change_user(c, "UPDATE user SET super_admin = ?2 WHERE id = ?1", user, yes)?;
            audit(c, now, Some(by.user), if yes { "super_admin.added" } else { "super_admin.removed" }, user)
        })
        .await
    }
    /// A disabled user cannot sign in, and their keys do not work. Nothing of theirs is deleted.
    pub async fn set_disabled(&self, by: &Account, user: UserId, yes: bool) -> Result<()> {
        let by = by.clone();
        self.tx(move |c, now| {
            need_super_admin(c, &by)?;
            if yes {
                need_other_super_admin(c, user)?;
            }
            change_user(c, "UPDATE user SET disabled = ?2 WHERE id = ?1", user, yes)?;
            run(c, "DELETE FROM browser WHERE user = ?1", [user.to_string()])?;
            audit(c, now, Some(by.user), if yes { "user.disabled" } else { "user.enabled" }, user)
        })
        .await?;
        self.tell_users().await?;
        if yes {
            // Enabling the user again must not bring an old session back.
            lock(&self.0.sessions).retain(|_, s| s.0 != user);
        }
        Ok(())
    }
    /// For what a super admin does outside this crate: checks that they are one, and writes it down.
    pub async fn admin_action(&self, by: &Account, what: &'static str, about: impl ToString) -> Result<()> {
        let (by, about) = (by.clone(), about.to_string());
        self.tx(move |c, now| {
            need_super_admin(c, &by)?;
            audit(c, now, Some(by.user), what, about)
        })
        .await
    }
    /// The newest first, at most 1000.
    pub async fn audit(&self, by: &Account) -> Result<Vec<AuditEntry>> {
        let by = by.clone();
        self.tx(move |c, _| {
            need_super_admin(c, &by)?;
            let read = |r: &Row| {
                let by: Option<String> = r.get(1)?;
                Ok(AuditEntry { at: r.get(0)?, by: by.and_then(|b| b.parse().ok()), what: r.get(2)?, about: r.get(3)? })
            };
            all(c, "SELECT at, by, what, about FROM audit ORDER BY id DESC LIMIT 1000", [], read)
        })
        .await
    }
}

fn change_user(c: &Connection, q: &str, user: UserId, yes: bool) -> Result<()> {
    if run(c, q, (user.to_string(), yes))? == 0 { Err(Error::new("user.not_found", "There is no such user.")) } else { Ok(()) }
}
