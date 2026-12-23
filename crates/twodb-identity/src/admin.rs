//! Commands for whoever runs the server, for when nobody can sign in any more.
use crate::{
    db::{MINUTE, all, audit, begin, id, one, open_file, run},
    recovery,
};
use rusqlite::{Connection, params};
use std::path::Path;
use twodb_contract::{Error, Result, UserId};
use twodb_workspace::jobs::now_ms;

const HELP: &str = "\
users                      all users, with their ids
recover <user>             a code to sign in with once, within an hour
super-admin add <user>
super-admin remove <user>
sign-out <user>            ends all their device and API keys, and signs them out of the hub
<user> is the id or the email address.";

/// Runs one command and gives back what to print. It may be used while the server runs. `args` are the
/// words after `twodb admin`. It asks for no sign-in: whoever can read the folder may do all of this.
pub fn admin(folder: &Path, args: &[&str]) -> Result<String> {
    if !folder.join("server.sqlite").exists() {
        return Err(Error::new("admin.no_server", format!("There is no server.sqlite in {}. Start the server once first.", folder.display())));
    }
    let c = open_file(folder).map_err(Error::internal)?;
    let tx = begin(&c)?;
    let now = now_ms();
    let text = match args {
        ["users"] => users(&tx)?,
        ["recover", who] => {
            let user = find(&tx, who)?;
            audit(&tx, now, None, "recovery_code.created", user)?;
            format!("Choose \"Recovery code\" on the sign-in page. Valid for one hour, once:\n{}", recovery::insert(&tx, user, Some(now + 60 * MINUTE))?)
        }
        ["super-admin", what @ ("add" | "remove"), who] => {
            let (user, yes) = (find(&tx, who)?, *what == "add");
            run(&tx, "UPDATE user SET super_admin = ?2 WHERE id = ?1", (user.to_string(), yes))?;
            if one(&tx, "SELECT 1 FROM user WHERE super_admin AND NOT disabled LIMIT 1", [], |_| Ok(()))?.is_none() {
                return Err(Error::new("last_super_admin", "The server needs at least one super admin."));
            }
            audit(&tx, now, None, if yes { "super_admin.added" } else { "super_admin.removed" }, user)?;
            "Done.".into()
        }
        ["sign-out", who] => {
            let user = find(&tx, who)?;
            let n = run(&tx, "UPDATE key SET revoked = ?2 WHERE user = ?1 AND revoked IS NULL", (user.to_string(), now))?;
            run(&tx, "DELETE FROM browser WHERE user = ?1", [user.to_string()])?;
            audit(&tx, now, None, "keys.revoked", user)?;
            format!("Ended {n} keys. Their apps delete their copy of the data.")
        }
        _ => HELP.into(),
    };
    tx.commit().map_err(Error::internal)?;
    Ok(text)
}

fn find(c: &Connection, who: &str) -> Result<UserId> {
    let q = "SELECT id FROM user WHERE id = ?1 OR email = ?2";
    one(c, q, params![who.to_uppercase(), who.to_lowercase()], |r| id(r, 0))?.ok_or_else(|| Error::new("user.not_found", format!("There is no user {who:?}.")))
}

fn users(c: &Connection) -> Result<String> {
    let read = |r: &rusqlite::Row| {
        let (admin, disabled): (bool, bool) = (r.get(3)?, r.get(4)?);
        let email: Option<String> = r.get(2)?;
        let extra = [admin.then_some("super admin"), disabled.then_some("disabled")].into_iter().flatten().collect::<Vec<_>>().join(", ");
        Ok(format!("{}  {}  {}  {extra}", r.get::<_, String>(0)?, r.get::<_, String>(1)?, email.unwrap_or("-".into())).trim_end().to_string())
    };
    let lines = all(c, "SELECT id, name, email, super_admin, disabled FROM user ORDER BY id", [], read)?;
    Ok(if lines.is_empty() { "There are no users yet.".into() } else { lines.join("\n") })
}
