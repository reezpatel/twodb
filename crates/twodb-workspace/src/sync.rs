//! Answers apps that were offline.
use crate::{Workspace, Workspaces, files::{lock, not_found}, people::is_member};
pub use db_sync::{Device, Outcome, Reason, Refused, Report, Waiting};
use db_sync::{Edit, Hook, Hub, Stop, Values};
use rusqlite::{Connection, params, types};
use std::{collections::{BTreeSet, HashMap}, io, path::Path, time::{Duration, Instant}};
use twodb_contract::{Error, Result, TableInfo, UserId, Value};

/// Trying at every sync would make the device download the tables again each time.
const FAILED_PAUSE: Duration = Duration::from_secs(10 * 60);

/// For a device that must not see or change everything its user may.
#[derive(Debug, Clone, Default)]
pub struct SyncLimits {
    /// Plugins whose tables it gets. The others wait.
    pub reads: Vec<String>,
    /// Full names of the tables whose rows it can change.
    pub changes: Vec<String>,
}

/// The plugins, as far as they follow changes of their tables.
pub trait Follow: Send + 'static {
    /// Whether the plugin wants to know about this table.
    fn wants(&self, table: &TableInfo) -> bool;
    /// Refuses a change. If only the spaces of a row changed, both values are the same.
    fn check(&mut self, db: &Connection, table: &TableInfo, old: Option<Vec<Value>>, new: Option<Vec<Value>>) -> Result<()>;
    fn changed(&mut self, db: &Connection, table: &TableInfo, old: Option<Vec<Value>>, new: Option<Vec<Value>>) -> Result<()>;
    /// Everything so far was undone, and it begins from the start.
    fn begin(&mut self) {}
    /// All changes are saved.
    fn saved(&mut self) {}
}

impl Workspace {
    /// The reply to one request of `db_sync::Device`. The tables of plugins that are switched off
    /// wait. So do those of a plugin whose code fails, so that everything else still syncs.
    pub async fn sync(&self, user: UserId, request: Vec<u8>, follow: impl Follow) -> Result<Vec<u8>> {
        self.sync_limited(user, request, follow, None).await
    }
    pub async fn sync_limited(&self, user: UserId, request: Vec<u8>, follow: impl Follow, limits: Option<SyncLimits>) -> Result<Vec<u8>> {
        if self.all.is_disabled(user) {
            return Err(not_found());
        }
        let (all, workspace, slot) = (self.all.clone(), self.id(), self.slot.clone());
        let workspace_id = workspace;
        self.with_hub(move |hub| {
            if !is_member(hub.conn(), user)? {
                return Err(not_found());
            }
            let tables = &all.0.tables.tables;
            let mut hook = Rules { tables: HashMap::new(), follow, created: vec![], unlinked: vec![], failed: None, limits };
            for t in tables.iter().filter(|t| t.sync) {
                if t.spaces || hook.limits.is_some() || hook.follow.wants(t) {
                    hook.tables.insert(t.full_name(), (*t, false));
                }
                if t.spaces {
                    hook.tables.insert(t.space_table(), (*t, true));
                }
            }
            let mut paused: BTreeSet<String> = all.0.off.read().unwrap_or_else(|e| e.into_inner()).clone();
            let unavailable: BTreeSet<String> = lock(&all.0.broken).get(&workspace_id).into_iter().flatten().map(|b| b.plugin.clone()).collect();
            paused.extend(unavailable);
            if let Some(l) = &hook.limits {
                paused.extend(tables.iter().map(|t| t.plugin).filter(|p| *p != "kernel" && !l.reads.iter().any(|r| r == p)).map(String::from));
            }
            let mut failing = crate::files::lock(&slot.failing);
            failing.retain(|_, when| when.elapsed() < FAILED_PAUSE);
            paused.extend(failing.keys().filter(|k| k.0 == user).map(|k| k.1.clone()));
            loop {
                // The table with the spaces of its rows waits with it, as a child.
                hub.pause(tables.iter().filter(|t| t.sync && paused.contains(t.plugin)).map(|t| t.full_name()));
                (hook.created, hook.unlinked, hook.failed) = (vec![], vec![], None);
                hook.follow.begin();
                let e = match hub.handle_with(&user.to_string(), &request, &mut hook) {
                    Ok(reply) => {
                        hook.follow.saved();
                        return Ok(reply);
                    }
                    Err(e) => e,
                };
                match (e, hook.failed) {
                    (db_sync::Error::Hook(why), Some(plugin)) if paused.insert(plugin.into()) => {
                        tracing::error!(plugin, %workspace, why, "cannot follow offline edits; the tables of this plugin wait");
                        failing.insert((user, plugin.into()), Instant::now());
                    }
                    (db_sync::Error::Protocol(why), _) => return Err(Error::new("sync.invalid", format!("This is not a sync request: {why}."))),
                    (db_sync::Error::Version, _) => return Err(Error::new("sync.other_version", "This app does not fit the server. Update the older one.")),
                    (e, _) => return Err(Error::internal(e)),
                }
            }
        })
        .await
    }

    /// Devices that did not sync for longer download everything again. Call it regularly.
    pub async fn trim_history(&self, keep: Duration) -> Result<()> {
        self.with_hub(move |hub| hub.trim_older(keep).map_err(Error::internal)).await
    }
}

impl Workspaces {
    /// Once after a backup was put back, while no server runs: devices then download everything again.
    /// Returns how many workspaces there are.
    pub fn mark_restored(folder: &Path) -> io::Result<usize> {
        let _lock = crate::files::lock_folder(folder)?;
        let mut n = 0;
        for entry in std::fs::read_dir(folder)? {
            let file = entry?.path().join(crate::files::FILE);
            if file.is_file() {
                let c = Connection::open(&file).map_err(io::Error::other)?;
                Hub::mark_restored(&c).map_err(|e| io::Error::other(format!("{}: {e}", file.display())))?;
                n += 1;
            }
        }
        Ok(n)
    }
}

type Key = (TableInfo, String);

struct Rules<F> {
    /// By full name. True for the table with the spaces of its rows.
    tables: HashMap<String, (TableInfo, bool)>,
    follow: F,
    /// New rows of tables with spaces.
    created: Vec<Key>,
    /// Rows that were taken out of a space.
    unlinked: Vec<(Key, String)>,
    failed: Option<&'static str>,
    limits: Option<SyncLimits>,
}

fn row(t: &TableInfo, v: &Values) -> Vec<Value> {
    let one = |v: &types::Value| match v {
        types::Value::Null => Value::Null,
        types::Value::Integer(n) => Value::Integer(*n),
        types::Value::Real(n) => Value::Real(*n),
        types::Value::Text(s) => Value::Text(s.clone()),
        types::Value::Blob(b) => Value::Blob(b.clone()),
    };
    t.columns.iter().map(|c| v.get(c.name).map_or(Value::Null, one)).collect()
}
fn stop(e: Error) -> Stop {
    if e.code == "internal" { Stop::Fail(e.detail.unwrap_or_default()) } else { Stop::Refuse { code: e.code.into_owned(), message: e.message.into_owned() } }
}
fn sql(e: rusqlite::Error) -> Stop {
    Stop::Fail(e.to_string())
}

impl<F: Follow> Rules<F> {
    fn run(&mut self, db: &Connection, e: &Edit, f: fn(&mut F, &Connection, &TableInfo, Option<Vec<Value>>, Option<Vec<Value>>) -> Result<()>) -> Result<(), Stop> {
        let (t, is_space) = self.tables[e.table];
        if !self.follow.wants(&t) {
            return Ok(());
        }
        let result = if is_space {
            // A new row was looked at already.
            if self.created.iter().any(|c| c.1 == e.id[0] && c.0.full_name() == t.full_name()) {
                return Ok(());
            }
            let names: Vec<_> = t.columns.iter().map(|c| c.name).collect();
            let read = |r: &rusqlite::Row| names.iter().enumerate().map(|(i, n)| Ok((n.to_string(), r.get(i)?))).collect::<rusqlite::Result<Vec<_>>>();
            let found = db.prepare_cached(&format!("SELECT {} FROM {} WHERE id = ?1", names.join(", "), t.full_name())).and_then(|mut q| q.query_row([e.id[0]], read));
            let now = row(&t, &Values::new(found.map_err(sql)?));
            f(&mut self.follow, db, &t, Some(now.clone()), Some(now))
        } else {
            f(&mut self.follow, db, &t, e.old.as_ref().map(|v| row(&t, v)), e.new.as_ref().map(|v| row(&t, v)))
        };
        result.map_err(|e| {
            let stop = stop(e);
            if let Stop::Fail(_) = stop {
                self.failed = Some(t.plugin);
            }
            stop
        })
    }
}

impl<F: Follow> Hook for Rules<F> {
    fn wants(&self, table: &str) -> bool {
        self.tables.contains_key(table)
    }
    fn check(&mut self, db: &Connection, e: &Edit) -> Result<(), Stop> {
        // The spaces of a row belong to its table.
        if let Some(l) = &self.limits
            && !l.changes.contains(&self.tables[e.table].0.full_name())
        {
            return Err(Stop::Refuse { code: "key.limited".into(), message: "This key cannot change this.".into() });
        }
        self.run(db, e, F::check)
    }
    fn changed(&mut self, db: &Connection, e: &Edit) -> Result<(), Stop> {
        self.run(db, e, F::changed)?;
        let (t, is_space) = self.tables[e.table];
        match (is_space, &e.old, &e.new) {
            (false, None, Some(_)) if t.spaces => self.created.push((t, e.id[0].into())),
            (true, Some(_), None) => self.unlinked.push(((t, e.id[0].into()), e.id[1].into())),
            _ => {}
        }
        Ok(())
    }

    /// A row must stay in at least one space. One that was added for a space that is gone cannot stay.
    fn end(&mut self, db: &Connection) -> Result<Vec<Refused>, Stop> {
        let mut refused = vec![];
        let homeless = |(t, id): &Key| -> Result<bool, Stop> {
            let q = format!("SELECT EXISTS(SELECT 1 FROM {} WHERE id = ?1) AND NOT EXISTS(SELECT 1 FROM {} WHERE item = ?1)", t.full_name(), t.space_table());
            db.prepare_cached(&q).and_then(|mut q| q.query_row([id], |r| r.get(0))).map_err(sql)
        };
        let mut refuse = |(t, id): &Key, code: &str, message: &str| refused.push(Refused { table: t.full_name(), id: vec![id.clone()], code: code.into(), message: message.into() });
        for row in &self.created {
            if homeless(row)? {
                db.execute(&format!("DELETE FROM {} WHERE id = ?1", row.0.full_name()), [&row.1]).map_err(sql)?;
                refuse(row, "scope.space_not_found", "The space of this entry no longer exists.");
            }
        }
        let mut back: Vec<&Key> = vec![];
        for (row, _) in &self.unlinked {
            if !back.iter().any(|b| b.1 == row.1 && b.0.full_name() == row.0.full_name()) && homeless(row)? {
                back.push(row);
                refuse(row, "scope.space_required", "An entry must be in at least one space.");
            }
        }
        for ((t, id), space) in &self.unlinked {
            if back.iter().any(|b| b.1 == *id && b.0.full_name() == t.full_name()) {
                let q = format!("INSERT INTO {}(item, space) SELECT ?1, id FROM kernel__space WHERE id = ?2", t.space_table());
                db.execute(&q, params![id, space]).map_err(sql)?;
            }
        }
        Ok(refused)
    }
}
