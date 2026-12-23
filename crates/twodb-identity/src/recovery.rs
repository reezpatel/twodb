//! Codes for somebody who has lost every other way to sign in.
use crate::{
    Account, Identity, SignIn,
    db::{audit, id, one, run},
    people::active,
    secret,
};
use rusqlite::{Connection, params};
use twodb_contract::{Error, Result, UserId};

const CODES: usize = 8;

pub(crate) fn insert(c: &Connection, user: UserId, expires: Option<i64>) -> Result<String> {
    let code = secret::code();
    run(c, "INSERT INTO recovery(hash, user, expires) VALUES(?1, ?2, ?3)", params![secret::code_hash(&code), user.to_string(), expires])?;
    Ok(code)
}

impl Identity {
    /// Eight new codes, each for one use. Earlier ones stop working. Shown once.
    pub async fn new_recovery_codes(&self, account: &Account) -> Result<Vec<String>> {
        let user = account.user;
        self.tx(move |c, now| {
            active(c, user)?;
            run(c, "DELETE FROM recovery WHERE user = ?1", [user.to_string()])?;
            audit(c, now, Some(user), "recovery_codes.created", user)?;
            (0..CODES).map(|_| insert(c, user, None)).collect()
        })
        .await
    }
    pub async fn recovery_codes_left(&self, account: &Account) -> Result<usize> {
        let user = account.user;
        let q = "SELECT count(*) FROM recovery WHERE user = ?1 AND expires IS NULL";
        Ok(self.tx(move |c, _| one(c, q, [user.to_string()], |r| r.get::<_, i64>(0))).await?.unwrap_or(0) as usize)
    }

    /// Signs in with such a code. The user should then add a new passkey or login.
    pub async fn recover(&self, code: &str) -> Result<SignIn> {
        let hash = secret::code_hash(code);
        self.change(|me| async move {
            let user = me
                .tx(move |c, now| {
                    let found = one(c, "SELECT user FROM recovery WHERE hash = ?1 AND coalesce(expires > ?2, 1)", params![hash, now], |r| id(r, 0))?;
                    let user: UserId = found.ok_or_else(|| Error::new("recovery.invalid", "This code is wrong, or was used already."))?;
                    active(c, user)?;
                    run(c, "DELETE FROM recovery WHERE hash = ?1", [hash])?;
                    audit(c, now, Some(user), "recovery_code.used", user)?;
                    Ok(user)
                })
                .await?;
            Ok(SignIn { account: Account { user }, is_new: false, open: me.need_home(user).await? })
        })
        .await
    }
}
