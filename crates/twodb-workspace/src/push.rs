//! Where to send notifications for closed apps.
use crate::{Workspace, people::is_member};
use rusqlite::params;
use twodb_contract::{Error, Result, UserId};

pub(crate) const TABLES: &str = "
    CREATE TABLE IF NOT EXISTS _kernel_push(plugin TEXT, address TEXT, user TEXT NOT NULL, public TEXT NOT NULL, secret TEXT NOT NULL,
      seen INTEGER NOT NULL, PRIMARY KEY(plugin, address)) STRICT, WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS _kernel_push_user ON _kernel_push(user, plugin, seen);";

/// More browsers than anybody uses. The one that was not opened for longest goes first.
const MOST: i64 = 20;

/// One browser of a user, with what it needs to read a message.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PushAddress {
    pub address: String,
    pub public: String,
    pub secret: String,
}

impl Workspace {
    /// An address belongs to one user: whoever uses the browser now.
    pub async fn add_push(&self, user: UserId, plugin: &str, a: PushAddress, now: i64) -> Result<()> {
        let plugin = plugin.to_string();
        self.transaction(move |c| {
            if !is_member(c, user)? {
                return Err(Error::new("member.not_found", "This user is not a member."));
            }
            let user = user.to_string();
            c.prepare_cached("INSERT OR REPLACE INTO _kernel_push(plugin, address, user, public, secret, seen) VALUES(?1, ?2, ?3, ?4, ?5, ?6)")
                .and_then(|mut q| q.execute(params![plugin, a.address, user, a.public, a.secret, now]))
                .map_err(Error::internal)?;
            let old = "DELETE FROM _kernel_push WHERE plugin = ?1 AND address IN
                (SELECT address FROM _kernel_push WHERE user = ?2 AND plugin = ?1 ORDER BY seen DESC, address LIMIT -1 OFFSET ?3)";
            c.execute(old, params![plugin, user, MOST]).map_err(Error::internal)?;
            Ok(())
        })
        .await
    }
    /// Empty for somebody who is no member any more.
    pub async fn push_addresses(&self, user: UserId, plugin: &str) -> Result<Vec<PushAddress>> {
        let plugin = plugin.to_string();
        self.transaction(move |c| {
            let mut q = c
                .prepare_cached("SELECT address, public, secret FROM _kernel_push WHERE user = ?1 AND plugin = ?2 ORDER BY address")
                .map_err(Error::internal)?;
            let rows = q.query_map([user.to_string(), plugin], |r| Ok(PushAddress { address: r.get(0)?, public: r.get(1)?, secret: r.get(2)? }));
            rows.and_then(|r| r.collect()).map_err(Error::internal)
        })
        .await
    }
    /// `None` for all addresses of the user, in all plugins.
    pub async fn remove_push(&self, user: UserId, one: Option<(&str, String)>) -> Result<()> {
        let one = one.map(|(plugin, address)| (plugin.to_string(), address));
        self.transaction(move |c| {
            match one {
                Some((plugin, address)) => c.execute("DELETE FROM _kernel_push WHERE plugin = ?1 AND address = ?2 AND user = ?3", params![plugin, address, user.to_string()]),
                None => c.execute("DELETE FROM _kernel_push WHERE user = ?1", [user.to_string()]),
            }
            .map_err(Error::internal)?;
            Ok(())
        })
        .await
    }
}
