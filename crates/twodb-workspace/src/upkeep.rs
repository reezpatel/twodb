//! Files of deleted rows, and spaces that are being deleted.
use crate::{Workspace, Workspaces, files::not_found, people};
use rusqlite::{Connection, params};
use std::{fs, io, time::SystemTime};
use twodb_contract::{
    Error, Event, Result, SpaceId, UserId, WorkspaceId,
    kernel::{SpaceDeleted, SpaceDeleting},
};

/// How many rows go in one transaction, so that others do not wait long.
const BATCH: i64 = 200;
/// Starts the name of a small file that remembers a deleted workspace until its files are gone.
const GONE: &str = "gone-";

/// How much of each kind a deleted space takes with it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Lost {
    pub plugin: &'static str,
    pub table: &'static str,
    pub rows: u64,
}

/// A file whose bytes can be removed or have to be looked at.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileRecord {
    pub plugin: String,
    pub id: String,
    pub size: u64,
    /// It may have smaller versions.
    pub image: bool,
}

fn all<T>(c: &Connection, sql: &str, p: impl rusqlite::Params, f: impl FnMut(&rusqlite::Row) -> rusqlite::Result<T>) -> Result<Vec<T>> {
    let mut q = c.prepare_cached(sql).map_err(Error::internal)?;
    q.query_map(p, f).map_err(Error::internal)?.collect::<rusqlite::Result<_>>().map_err(Error::internal)
}
fn run(c: &Connection, sql: &str, p: impl rusqlite::Params) -> Result<usize> {
    c.prepare_cached(sql).and_then(|mut q| q.execute(p)).map_err(Error::internal)
}
/// Rows of `table` that are in space `?1` and in no other.
fn only_here(links: &str) -> String {
    format!("SELECT l.item FROM {links} l WHERE l.space = ?1 AND NOT EXISTS(SELECT 1 FROM {links} o JOIN kernel__space s ON s.id = o.space WHERE o.item = l.item AND o.space <> l.space)")
}

/// Seconds since 1970.
pub fn now() -> i64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64)
}

impl Workspace {
    fn with_spaces(&self) -> Vec<(&'static str, &'static str, String, String)> {
        let tables = &self.all.0.tables.tables;
        tables.iter().filter(|t| t.spaces).map(|t| (t.plugin, t.name, t.full_name(), t.space_table())).collect()
    }

    /// What [`delete_space`](Self::delete_space) would delete, to show it first. Rows of other
    /// members are counted too.
    pub async fn delete_space_preview(&self, by: UserId, space: SpaceId) -> Result<Vec<Lost>> {
        let tables = self.with_spaces();
        self.transaction(move |c| {
            people::need_owner(c, by)?;
            people::need_space(c, space)?;
            let mut lost = vec![];
            for (plugin, table, _, links) in tables {
                let n = all(c, &format!("SELECT count(*) FROM ({})", only_here(&links)), [space.to_string()], |r| r.get::<_, i64>(0))?[0];
                if n > 0 {
                    lost.push(Lost { plugin, table, rows: n as u64 });
                }
            }
            Ok(lost)
        })
        .await
    }

    /// Deletes a space with everything that is in no other space. The space is gone at once, its rows
    /// a little later: first every plugin that listens to `SpaceDeleting` must have handled it. If the server stops in between, [`finish_deleting`](Self::finish_deleting)
    /// goes on.
    pub async fn delete_space(&self, by: UserId, space: SpaceId) -> Result<()> {
        let w = self.clone();
        self.transaction(move |c| {
            people::need_owner(c, by)?;
            people::need_space(c, space)?;
            if all(c, "SELECT count(*) FROM kernel__space", [], |r| r.get::<_, i64>(0))? == [1] {
                return Err(Error::new("space.last", "The last space cannot be deleted."));
            }
            run(c, "INSERT INTO _kernel_deleting(space) VALUES(?1)", [space.to_string()])?;
            run(c, "DELETE FROM kernel__space WHERE id = ?1", [space.to_string()])?;
            w.all.0.tell(c, w.id(), &SpaceDeleting { space }, Some(&format!("space/{space}")))
        })
        .await?;
        self.finish_deleting().await
    }

    /// Deletes what is left of deleted spaces, except those that a plugin still has to clean up.
    pub async fn finish_deleting(&self) -> Result<()> {
        while self.delete_batch().await? {}
        Ok(())
    }

    /// False if there was nothing to do.
    async fn delete_batch(&self) -> Result<bool> {
        let (w, tables) = (self.clone(), self.with_spaces());
        self.transaction(move |c| {
            let ready = "SELECT space FROM _kernel_deleting d WHERE NOT EXISTS(
                SELECT 1 FROM _kernel_job WHERE name = ?1 AND key = 'space/' || d.space AND state <> 2) LIMIT 1";
            let Some(space) = all(c, ready, [SpaceDeleting::NAME], |r| r.get::<_, String>(0))?.pop() else { return Ok(false) };
            for (_, _, name, links) in tables {
                let rows = run(c, &format!("DELETE FROM {name} WHERE id IN ({} LIMIT ?2)", only_here(&links)), params![space, BATCH])?;
                if rows > 0 {
                    return Ok(true);
                }
                let sql = format!("DELETE FROM {links} WHERE space = ?1 AND item IN (SELECT item FROM {links} WHERE space = ?1 LIMIT ?2)");
                if run(c, &sql, params![space, BATCH])? > 0 {
                    return Ok(true);
                }
            }
            run(c, "DELETE FROM _kernel_deleting WHERE space = ?1", [&space])?;
            w.all.0.tell(c, w.id(), &SpaceDeleted { space: space.parse().map_err(Error::internal)? }, None)?;
            Ok(true)
        })
        .await
    }

    /// The most that all files together may have, in bytes, instead of the server's own limit. `None`
    /// removes it again. Whoever may do this is checked by the caller.
    pub async fn set_file_limit(&self, bytes: Option<u64>) -> Result<()> {
        self.transaction(move |c| {
            run(c, "DELETE FROM _kernel_kv WHERE plugin = 'kernel' AND key = 'file_limit'", [])?;
            if let Some(bytes) = bytes {
                run(c, "INSERT INTO _kernel_kv VALUES('kernel', 0, 'file_limit', ?1)", [bytes.to_string().into_bytes()])?;
            }
            Ok(())
        })
        .await
    }
    /// How many bytes the files of each plugin have. Deleted files do not count.
    pub async fn file_usage(&self) -> Result<Vec<(String, u64)>> {
        let sql = "SELECT plugin, sum(size) FROM _kernel_file WHERE deleted IS NULL GROUP BY plugin ORDER BY plugin";
        self.transaction(move |c| all(c, sql, [], |r| Ok((r.get(0)?, r.get::<_, i64>(1)? as u64)))).await
    }

    /// Files deleted before `time`. From now on no row can have them back.
    pub async fn take_deleted_files(&self, time: i64) -> Result<Vec<FileRecord>> {
        self.transaction(move |c| {
            let found = records(c, "SELECT plugin, id, size, kind LIKE 'image/%' FROM _kernel_file WHERE deleted < ?1 LIMIT ?2", params![time, BATCH])?;
            for f in &found {
                run(c, "UPDATE _kernel_file SET place = '' WHERE id = ?1", [&f.id])?;
            }
            Ok(found)
        })
        .await
    }
    pub async fn forget_file(&self, id: String) -> Result<()> {
        self.transaction(move |c| run(c, "DELETE FROM _kernel_file WHERE id = ?1 AND place = ''", [id]).map(|_| ())).await
    }

    /// Uploads whose link ended before `time`, and nobody has said whether the file arrived.
    pub async fn open_uploads(&self, time: i64) -> Result<Vec<FileRecord>> {
        self.transaction(move |c| records(c, "SELECT plugin, id, size, kind LIKE 'image/%' FROM _kernel_file WHERE link_until < ?1 LIMIT ?2", params![time, BATCH])).await
    }
    /// If it did not arrive, it no longer counts. It can be uploaded with a new link. `time` is the
    /// one given to `open_uploads`, so a newer link is left alone.
    pub async fn close_upload(&self, file: FileRecord, time: i64, arrived: bool) -> Result<()> {
        let sql = "UPDATE _kernel_file SET link_until = NULL, stored = ?3, size = CASE WHEN ?3 THEN size ELSE 0 END WHERE id = ?1 AND link_until < ?2";
        self.transaction(move |c| run(c, sql, params![file.id, time, arrived]).map(|_| ())).await
    }
}

fn records(c: &Connection, sql: &str, p: impl rusqlite::Params) -> Result<Vec<FileRecord>> {
    all(c, sql, p, |r| Ok(FileRecord { plugin: r.get(0)?, id: r.get(1)?, size: r.get::<_, i64>(2)? as u64, image: r.get(3)? }))
}

impl Workspaces {
    pub(crate) fn remember_gone(&self, id: WorkspaceId) -> io::Result<()> {
        let mut f = fs::File::create(self.0.folder.join(format!("{GONE}{id}")))?;
        io::Write::write_all(&mut f, now().to_string().as_bytes())?;
        f.sync_all()
    }
    /// Workspaces deleted before `time` whose files are still there.
    pub fn gone(&self, time: i64) -> io::Result<Vec<WorkspaceId>> {
        let mut found = vec![];
        for entry in fs::read_dir(&self.0.folder)? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            let Some(id) = name.strip_prefix(GONE).and_then(|id| id.parse().ok()) else { continue };
            // Still there: the server stopped in the middle of deleting it.
            let when = fs::read_to_string(entry.path())?.parse().unwrap_or(i64::MAX);
            if when < time && matches!(self.get(id), Err(e) if e == not_found()) {
                found.push(id);
            }
        }
        Ok(found)
    }
    pub fn forget_gone(&self, id: WorkspaceId) -> io::Result<()> {
        fs::remove_file(self.0.folder.join(format!("{GONE}{id}")))
    }
}
