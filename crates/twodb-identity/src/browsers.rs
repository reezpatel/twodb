//! People who are signed in to the hub, the website of the server. Their browser has a cookie.
use crate::{
    Access, Account, Identity,
    db::{HOUR, MINUTE, audit, id, one, run},
    invites::by_member,
    people::active,
    secret,
};
use rusqlite::params;
use twodb_contract::{Error, Result, WorkspaceId};

/// Ends when it is not used for so long,
const IDLE: i64 = HOUR;
/// or in any case after this.
const LONGEST: i64 = 12 * HOUR;
/// How long after signing in the user may do what could lock them or others out.
const FRESH: i64 = 10 * MINUTE;
/// Writing it down for every call would be slow.
const USED_EVERY: i64 = MINUTE;

impl Identity {
    /// The token for the cookie. Only its hash is kept.
    pub async fn start_browser(&self, account: &Account) -> Result<String> {
        let (user, token) = (account.user, secret::long());
        let hash = secret::hash(&token);
        self.tx(move |c, now| {
            active(c, user)?;
            run(c, "INSERT INTO browser(hash, user, created, used) VALUES(?1, ?2, ?3, ?3)", params![hash, user.to_string(), now])?;
            audit(c, now, Some(user), "browser.signed_in", user)
        })
        .await?;
        Ok(token)
    }
    pub async fn browser(&self, token: &str) -> Result<Account> {
        Ok(self.find_browser(token).await?.0)
    }
    /// The same for risky changes: only for the 10 minutes after signing in. `session.confirm` later.
    pub async fn fresh_browser(&self, token: &str) -> Result<Account> {
        let (account, created) = self.find_browser(token).await?;
        if created + FRESH <= self.now() {
            return Err(Error::new("session.confirm", "Please confirm that it is you."));
        }
        Ok(account)
    }
    async fn find_browser(&self, token: &str) -> Result<(Account, i64)> {
        let hash = secret::hash(token);
        self.tx(move |c, now| {
            let q = "SELECT user, used, created FROM browser WHERE hash = ?1 AND used > ?2 AND created > ?3";
            let found = one(c, q, params![hash, now - IDLE, now - LONGEST], |r| Ok((id(r, 0)?, r.get::<_, i64>(1)?, r.get(2)?)))?;
            let (user, used, created) = found.ok_or_else(crate::people::session_ended)?;
            active(c, user)?;
            if used + USED_EVERY <= now {
                run(c, "UPDATE browser SET used = ?2 WHERE hash = ?1", params![hash, now])?;
            }
            Ok((Account { user }, created))
        })
        .await
    }
    /// What this person may do in one of their workspaces.
    pub async fn enter(&self, account: &Account, workspace: WorkspaceId) -> Result<Access> {
        let user = account.user;
        self.tx(move |c, _| by_member(c, user, workspace)).await?;
        Ok(Access::in_browser(user, workspace))
    }
    pub async fn end_browser(&self, token: &str) -> Result<()> {
        let hash = secret::hash(token);
        self.tx(move |c, _| run(c, "DELETE FROM browser WHERE hash = ?1", [hash]).map(|_| ())).await
    }
    /// All of the user, also the one that asks. They get no notifications any more either.
    pub async fn end_browsers(&self, account: &Account) -> Result<()> {
        let user = account.user;
        for home in self.homes(account).await? {
            self.0.workspaces.get(home.id)?.remove_push(user, None).await?;
        }
        self.tx(move |c, now| {
            run(c, "DELETE FROM browser WHERE user = ?1", [user.to_string()])?;
            audit(c, now, Some(user), "browsers.signed_out", user)
        })
        .await
    }
}

pub(crate) fn forget_old(c: &rusqlite::Connection, now: i64) -> Result<()> {
    run(c, "DELETE FROM browser WHERE used <= ?1 OR created <= ?2", [now - IDLE, now - LONGEST]).map(|_| ())
}
