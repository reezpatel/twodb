//! The encrypted file with the copy of a workspace.
use crate::{homes::Unsent, lock, search, tables::Tables};
use db_sync::{Clock, Device};
use rusqlite::{Connection, ErrorCode, OptionalExtension};
use std::{
    collections::BTreeSet,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering::Relaxed},
    },
};
use twodb_contract::{Error, Result};

const FILE: &str = "data.db";

/// What the client itself keeps. The names cannot be those of a plugin or of `db-sync`.
const OWN: &str = "
    CREATE TABLE IF NOT EXISTS _client_note(name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT, WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS _client_refused(id INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT NOT NULL, key TEXT NOT NULL, code TEXT NOT NULL, message TEXT NOT NULL, at INTEGER NOT NULL, row TEXT) STRICT;
    -- Files that still have to be sent. `code` is empty until the server refuses one.
    CREATE TABLE IF NOT EXISTS _client_upload(file TEXT PRIMARY KEY, tbl TEXT NOT NULL, key TEXT NOT NULL, kind TEXT NOT NULL, size INTEGER NOT NULL, code TEXT NOT NULL DEFAULT '', message TEXT NOT NULL DEFAULT '') STRICT;
    -- Files that the server has as well. `used` is a counter, not a time.
    CREATE TABLE IF NOT EXISTS _client_kept(name TEXT PRIMARY KEY, file TEXT NOT NULL, tbl TEXT NOT NULL, key TEXT NOT NULL, kind TEXT NOT NULL, size INTEGER NOT NULL, used INTEGER NOT NULL) STRICT;
    -- What the server says about members and does not sync.
    CREATE TABLE IF NOT EXISTS _client_person(user TEXT PRIMARY KEY, name TEXT NOT NULL, disabled INTEGER NOT NULL) STRICT, WITHOUT ROWID;";

pub(crate) struct Database {
    pub device: Device,
    folder: PathBuf,
    key: [u8; 32],
    changed: Arc<Mutex<BTreeSet<String>>>,
    /// How many rows were added or changed since the start.
    pub written: Arc<AtomicU64>,
}

pub(crate) enum Failed {
    /// The key does not fit, or this is no database any more.
    Unreadable,
    Other(Error),
}
impl From<rusqlite::Error> for Failed {
    fn from(e: rusqlite::Error) -> Self {
        if e.sqlite_error_code() == Some(ErrorCode::NotADatabase) { Failed::Unreadable } else { Failed::Other(Error::internal(e)) }
    }
}

fn connect(folder: &Path, key: &[u8; 32]) -> Result<Connection, Failed> {
    let c = Connection::open(folder.join(FILE))?;
    let key: String = key.iter().map(|b| format!("{b:02x}")).collect();
    // Ready to use, so SQLCipher does not have to make a key out of a password first.
    // The error would contain the key.
    c.execute_batch(&format!("PRAGMA key = \"x'{key}'\""))
        .map_err(|_| Failed::Other(Error::internal("the key of the database cannot be set")))?;
    // Plain SQLite ignores the line above, and would write everything readable.
    let version: Option<String> = c.query_row("PRAGMA cipher_version", [], |r| r.get(0)).optional()?;
    if version.is_none_or(|v| v.is_empty()) {
        return Err(Failed::Other(Error::internal("this app was built without SQLCipher")));
    }
    c.query_row("SELECT count(*) FROM sqlite_schema", [], |_| Ok(()))?;
    c.busy_timeout(std::time::Duration::from_secs(10))?;
    // FULL: with less, the last edits could be missing after the battery ran out, although the server has
    // them. It would then take the next ones for a repetition. A Mac needs `fullfsync` for that.
    c.execute_batch("PRAGMA temp_store = MEMORY; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA fullfsync = ON;")?;
    Ok(c)
}

fn migrate(c: &Connection, plugins: &[(&str, &[&str])]) -> rusqlite::Result<()> {
    c.execute_batch("CREATE TABLE IF NOT EXISTS _client_migration(plugin TEXT PRIMARY KEY, done INTEGER NOT NULL) STRICT")?;
    // These markers were introduced after encrypted app databases already existed. Their schemas are
    // current enough to skip creation-only migrations, but the newly supplied data migrations must run.
    // A database made by this version has no old rows to purge and can start at the newest step.
    let has_device_table =
        c.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = '_sync_device')", [], |r| {
            r.get::<_, bool>(0)
        })?;
    let existing = has_device_table && c.query_row("SELECT EXISTS(SELECT 1 FROM _sync_device)", [], |r| r.get::<_, bool>(0))?;
    for (plugin, steps) in plugins {
        let done: Option<i64> = c.query_row("SELECT done FROM _client_migration WHERE plugin = ?1", [plugin], |r| r.get(0)).optional()?;
        let done = done.unwrap_or(if existing { 0 } else { steps.len() as i64 });
        if done > steps.len() as i64 {
            return Err(rusqlite::Error::InvalidParameterName(format!("{plugin}: the data was last used by a newer version")));
        }
        let tx = c.unchecked_transaction()?;
        for sql in &steps[done as usize..] {
            tx.execute_batch(sql)?;
        }
        tx.execute("INSERT OR REPLACE INTO _client_migration VALUES(?1, ?2)", rusqlite::params![plugin, steps.len() as i64])?;
        tx.commit()?;
    }
    Ok(())
}

#[cfg(test)]
mod migration_tests {
    use super::*;
    use rusqlite::Connection;

    #[test]
    fn once_only_migrations_are_atomic() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch("CREATE TABLE _client_migration(plugin TEXT PRIMARY KEY, done INTEGER NOT NULL) STRICT; INSERT INTO _client_migration VALUES('example', 0)").unwrap();
        let plugins = [(
            "example",
            &["CREATE TABLE example(id TEXT PRIMARY KEY); INSERT INTO example VALUES('one')", "INSERT INTO example VALUES('two')"][..],
        )];
        migrate(&c, &plugins).unwrap();
        assert_eq!(c.query_row("SELECT group_concat(id) FROM example", [], |r| r.get::<_, String>(0)).unwrap(), "one,two");
        let again = [("example", &["CREATE TABLE example(id TEXT PRIMARY KEY)", "INSERT INTO example VALUES('never')"][..])];
        migrate(&c, &again).unwrap();
        assert_eq!(c.query_row("SELECT count(*) FROM example", [], |r| r.get::<_, i64>(0)).unwrap(), 2);
    }

    #[test]
    fn migration_runs_on_an_existing_device() {
        let plugins = [("example", &["DELETE FROM example WHERE retired = 1", "ALTER TABLE example DROP COLUMN retired"][..])];
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch("CREATE TABLE example(id TEXT PRIMARY KEY, retired INTEGER NOT NULL); INSERT INTO example VALUES('old', 1), ('keep', 0); CREATE TABLE _client_migration(plugin TEXT PRIMARY KEY, done INTEGER NOT NULL) STRICT; INSERT INTO _client_migration VALUES('example', 0)").unwrap();
        migrate(&c, &plugins).unwrap();
        assert_eq!(c.query_row("SELECT group_concat(id) FROM example", [], |r| r.get::<_, String>(0)).unwrap(), "keep");
        assert_eq!(
            c.query_row("SELECT count(*) FROM pragma_table_info('example') WHERE name='retired'", [], |r| r.get::<_, i64>(0)).unwrap(),
            0
        );
    }
    #[test]
    fn migration_runs_and_marks_an_unmarked_existing_device() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch("CREATE TABLE _sync_device(id BLOB); INSERT INTO _sync_device VALUES(x'00'); CREATE TABLE example(id TEXT PRIMARY KEY); INSERT INTO example VALUES('keep')").unwrap();
        let plugins = [("example", &["INSERT INTO example VALUES('migrated')"][..])];
        migrate(&c, &plugins).unwrap();
        assert_eq!(c.query_row("SELECT done FROM _client_migration WHERE plugin = 'example'", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
        assert_eq!(c.query_row("SELECT group_concat(id) FROM example", [], |r| r.get::<_, String>(0)).unwrap(), "keep,migrated");
        migrate(&c, &plugins).unwrap();
        assert_eq!(c.query_row("SELECT count(*) FROM example", [], |r| r.get::<_, i64>(0)).unwrap(), 2);
    }
}

impl Database {
    pub fn exists(folder: &Path) -> bool {
        folder.join(FILE).exists()
    }
    /// Also gives a second connection that only reads, so that screens do not wait while a sync is saved.
    pub fn open(
        folder: &Path,
        key: &[u8; 32],
        tables: &Tables,
        migrations: &[(&str, &[&str])],
        clock: Clock,
    ) -> Result<(Database, Connection), Failed> {
        let mut c = connect(folder, key)?;
        let (changed, written) = (Arc::new(Mutex::new(BTreeSet::new())), Arc::new(AtomicU64::new(0)));
        let (to, count) = (changed.clone(), written.clone());
        c.update_hook(Some(move |_, _: &str, table: &str, _| {
            if !table.starts_with('_') {
                count.fetch_add(1, Relaxed);
                let mut to = lock(&to);
                if !to.contains(table) {
                    to.insert(table.to_string());
                }
            }
        }))?;
        let device = Device::open_with_clock(c, tables.schema(), clock).map_err(|e| match e {
            db_sync::Error::Sqlite(e) => e.into(),
            // E.g. an older app after a newer one. What is in it is not lost.
            db_sync::Error::Schema(why) => Failed::Other(Error {
                detail: Some(why),
                ..Error::new("database.other_app", "The data on this device belongs to another version of the app.")
            }),
            e => Failed::Other(Error::internal(e)),
        })?;
        device.conn().execute_batch(OWN)?;
        migrate(device.conn(), migrations).map_err(|e| Failed::Other(Error::internal(e)))?;
        // Copies from before it had this column.
        if device
            .conn()
            .query_row("SELECT count(*) FROM pragma_table_info('_client_refused') WHERE name = 'row'", [], |r| r.get::<_, i64>(0))?
            == 0
        {
            device.conn().execute_batch("ALTER TABLE _client_refused ADD COLUMN row TEXT")?;
        }
        tables.indexes(device.conn())?;
        search::install(device.conn(), &tables.searches)?;
        lock(&changed).clear();
        let reader = connect(folder, key)?;
        reader.execute_batch("PRAGMA query_only = ON")?;
        reader.set_prepared_statement_cache_capacity(128);
        // Every page that is read again has to be decrypted again, which takes longer than anything else. In KB.
        reader.execute_batch("PRAGMA cache_size = -32000")?;
        Ok((Database { device, folder: folder.into(), key: *key, changed, written }, reader))
    }
    /// Keeps seeing what is there now, for as long as it lives. `None` if nothing can be refused. Not kept open, as each
    /// connection needs three open files.
    pub fn before(&self) -> Result<Option<Connection>> {
        if !self.device.has_unsent().map_err(Error::internal)? {
            return Ok(None);
        }
        let c = connect(&self.folder, &self.key).map_err(|e| match e {
            Failed::Unreadable => Error::internal("the database cannot be read any more"),
            Failed::Other(e) => e,
        })?;
        // The first read decides what it sees.
        c.execute_batch("PRAGMA query_only = ON; BEGIN; SELECT 1 FROM _client_note LIMIT 1").map_err(Error::internal)?;
        Ok(Some(c))
    }
    /// The tables that were changed since the last time, whether that was saved or not.
    pub fn take_changed(&self) -> BTreeSet<String> {
        std::mem::take(&mut *lock(&self.changed))
    }

    pub fn unsent(&self) -> Result<Unsent> {
        let files = self.device.conn().query_row("SELECT count(*) FROM _client_upload", [], |r| r.get(0)).map_err(Error::internal)?;
        Ok(Unsent { edits: self.device.has_unsent().map_err(Error::internal)?, files })
    }

    pub fn note(&self, name: &str) -> Result<Option<String>> {
        self.device
            .conn()
            .query_row("SELECT value FROM _client_note WHERE name = ?1", [name], |r| r.get(0))
            .optional()
            .map_err(Error::internal)
    }
    pub fn set_note(&self, name: &str, value: &str) -> Result<()> {
        self.device.conn().execute("INSERT OR REPLACE INTO _client_note VALUES(?1, ?2)", [name, value]).map(|_| ()).map_err(Error::internal)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What the search needs: FTS5 is there, and its tables are encrypted too.
    #[test]
    fn full_text_search_works_encrypted() {
        let folder = tempfile::tempdir().unwrap();
        let tables = Tables::new(vec![], vec![], vec![], vec![]).unwrap();
        let open = |key| Database::open(folder.path(), key, &tables, &[], db_sync::system_clock());
        let Ok((db, reader)) = open(&[5; 32]) else { panic!("it does not open") };
        let c = db.device.conn();
        c.execute_batch("CREATE VIRTUAL TABLE _client_words USING fts5(text, tokenize = \"unicode61 remove_diacritics 2\"); INSERT INTO _client_words VALUES('Rechnung für Zoë'), ('Zebrafish')").unwrap();
        let found: String =
            reader.query_row("SELECT text FROM _client_words WHERE _client_words MATCH 'zoe AND rech*'", [], |r| r.get(0)).unwrap();
        assert_eq!(found, "Rechnung für Zoë");
        assert!(reader.execute("DELETE FROM _client_words", []).is_err(), "this one only reads");
        for c in [c, &reader] {
            let set = |name| c.query_row(&format!("PRAGMA {name}"), [], |r| r.get::<_, i64>(0)).unwrap();
            assert_eq!(
                ["temp_store", "synchronous", "fullfsync"].map(set),
                [2, 2, 1],
                "nothing readable in temporary files, and safe if the battery runs out"
            );
        }
        for f in std::fs::read_dir(folder.path()).unwrap() {
            let bytes = std::fs::read(f.unwrap().path()).unwrap();
            assert!(!bytes.windows(9).any(|w| w.eq_ignore_ascii_case(b"zebrafish")));
        }
        c.execute_batch("ALTER TABLE _client_refused DROP COLUMN row").unwrap();
        drop((db, reader));
        let Ok((db, _)) = open(&[5; 32]) else { panic!("an older copy does not open") };
        assert!(db.device.conn().prepare("SELECT row FROM _client_refused").is_ok());
        drop(db);
        assert!(matches!(open(&[6; 32]), Err(Failed::Unreadable)) && open(&[5; 32]).is_ok());
    }
}
