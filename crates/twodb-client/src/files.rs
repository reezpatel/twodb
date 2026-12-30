//! Files that wait to be sent, and files that were opened. All of them are encrypted.
use crate::{
    Workspace, blocking,
    data::{RowAt, Tx, not_found},
    homes::save_folder,
    lock,
    screen::ScreenEdit,
    server::{Asked, FAILED, UNREACHABLE, WRONG_CERTIFICATE, next_bytes},
    sync::pause,
    tables::to_sql,
    vault::{OpenFile, PIECE, Sealer},
    workspace::Inner,
};
use bytes::Bytes;
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use serde_json::{Value as Json, json};
use std::{
    collections::{BTreeSet, HashMap, HashSet},
    fs,
    io::Read,
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering::Relaxed},
    },
    time::Duration,
};
use tokio::{
    sync::{Mutex as AsyncMutex, mpsc},
    time::{Instant, sleep, sleep_until},
};
use twodb_contract::{Error, FileId, Result, UploadLink, Value};

/// If nothing moves for so long, the connection is gone.
const STUCK: Duration = Duration::from_secs(120);
/// When the server cannot be reached, trying the other files as well makes no sense.
const ALL: &str = "";
const NO_SPACE_WAIT: Duration = Duration::from_secs(10 * 60);

/// A copy of a file, ready for a row: put `id` into its column, then call [`Tx::send_file`] in the same
/// transaction. Made by [`Workspace::add_file`]. If it is not used, it is removed at the next start.
#[derive(Debug)]
pub struct NewFile {
    pub id: FileId,
    kind: String,
    size: u64,
}
/// A downloaded encrypted file's stable cache identity.
#[derive(Debug, Clone)]
pub struct CachedFile {
    pub id: FileId,
    pub size: u64,
    pub kind: String,
}

impl NewFile {
    /// In bytes.
    pub fn size(&self) -> u64 {
        self.size
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum UploadState {
    /// For the network, or for its row to be sent.
    Waiting,
    Uploading,
    /// The workspace is full. It is tried again later.
    NoSpace,
    /// The server does not want it, see `error`.
    Failed,
}
/// A file that the server does not have yet.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Upload {
    pub file: FileId,
    pub at: RowAt,
    pub kind: String,
    pub size: u64,
    /// So many bytes are on their way.
    pub sent: u64,
    pub state: UploadState,
    pub error: Option<Error>,
}

/// Which version of an image to open.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FileVersion {
    #[default]
    Original,
    /// 320 pixels, for lists.
    Small,
    /// 1600 pixels, for a full screen.
    Large,
}
impl FileVersion {
    fn name(self, file: &str) -> String {
        match self {
            FileVersion::Original => file.into(),
            FileVersion::Small => format!("{file}-small"),
            FileVersion::Large => format!("{file}-large"),
        }
    }
}

/// What is going on now. After a restart, everything is tried at once.
#[derive(Default)]
pub(crate) struct Uploading {
    one_at_a_time: AsyncMutex<()>,
    now: Mutex<Option<(String, Arc<AtomicU64>)>>,
    /// Those whose rows the server has. After a restart, the first sync tells.
    ready: Mutex<HashSet<String>>,
    /// Rows with files have changed, so some files may belong to nothing now.
    pub changed: AtomicBool,
    /// How often it failed, and when to try again. [`ALL`] stands for all of them.
    later: Mutex<HashMap<String, (u32, Instant)>>,
    /// Counts how often everything was to be tried again at once.
    again: AtomicU64,
    /// When there is something to do again.
    next: Mutex<Option<Instant>>,
}
impl Uploading {
    pub fn try_all(&self) {
        let mut later = lock(&self.later);
        self.again.fetch_add(1, Relaxed);
        later.remove(ALL);
        later.values_mut().for_each(|l| l.1 = Instant::now());
    }
    pub fn ready(&self, files: Vec<String>) {
        *lock(&self.ready) = files.into_iter().collect();
    }
}

#[derive(Clone)]
struct Waiting {
    file: String,
    at: RowAt,
    kind: String,
    size: u64,
    code: String,
    message: String,
}

pub(crate) fn disk(e: impl std::fmt::Display) -> Error {
    Error::internal(format!("a file on this device: {e}"))
}
/// A path inside the current workspace, never a user-supplied absolute path or traversal.
pub(crate) fn private_file(folder: &std::path::Path, id: &str, name: &str) -> Result<std::path::PathBuf> {
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b"-._".contains(&b)) {
        return Err(Error::new("file.invalid", "The local file id is invalid."));
    }
    Ok(folder.join(format!("{id}-{name}")))
}

fn lost(detail: Option<String>) -> Error {
    Error { detail, ..Error::new("file.lost", "The file on this device is damaged.") }
}

pub(crate) fn note_file(tx: &Tx, f: &NewFile, at: &RowAt) -> Result<()> {
    let id = f.id.to_string();
    tx.tables.to_write(&at.table)?;
    if !tx.has_file(at, &id)? {
        return Err(Error::new("file.no_row", "Save the row with the id of the file first."));
    }
    let key = serde_json::to_string(&at.key).map_err(Error::internal)?;
    let values =
        [id, at.table.clone(), key, f.kind.clone()].map(Value::Text).into_iter().chain([Value::Integer(f.size as i64)]).collect::<Vec<_>>();
    tx.run("INSERT INTO _client_upload(file, tbl, key, kind, size) VALUES(?, ?, ?, ?, ?)", &values).map(|_| ())
}

impl Workspace {
    /// Copies a file to a safe place, encrypted. Works without a network. `kind` looks like `image/png`.
    pub fn add_file(&self, from: impl Read, kind: &str) -> Result<NewFile> {
        self.add_file_as(FileId::new(), from, kind)
    }
    /// Encrypts a file under the id already assigned by a screen. The row and upload handle must
    /// name the same file; allocating another id here would leave the saved row pointing nowhere.
    pub fn add_file_as(&self, id: FileId, mut from: impl Read, kind: &str) -> Result<NewFile> {
        let path = self.0.file(&id.to_string());
        let mut copy = || {
            let mut to = Sealer::new(&self.0.database_key, &id.to_string(), &path)?;
            let mut buffer = vec![0; PIECE];
            loop {
                match from.read(&mut buffer) {
                    Ok(0) => {
                        let size = to.finish()?;
                        // So that its name is not lost either if the battery runs out.
                        save_folder(&self.0.folder.join("files")).map_err(disk)?;
                        return Ok(size);
                    }
                    Ok(n) => to.write(&buffer[..n])?,
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                    Err(e) => {
                        return Err(Error { detail: Some(e.to_string()), ..Error::new("file.unreadable", "This file cannot be read.") });
                    }
                }
            }
        };
        match copy() {
            Ok(size) => Ok(NewFile { id, kind: kind.into(), size }),
            Err(e) => {
                let _ = fs::remove_file(&path);
                Err(e)
            }
        }
    }
    /// Removes a new file again, if the edit it was for did not work.
    pub fn drop_file(&self, new: NewFile) {
        let _ = fs::remove_file(self.0.file(&new.id.to_string()));
    }
    /// For screens: an insert or update, with a new file in this column.
    pub fn screen_add_file(&self, edit: ScreenEdit, column: &str, from: impl Read, kind: &str) -> Result<RowAt> {
        self.screen_add_new_file(edit, column, || self.add_file(from, kind))
    }
    /// Stores bytes under the exact id that the page has already put in the row.
    pub fn screen_add_file_as(&self, edit: ScreenEdit, column: &str, id: FileId, from: impl Read, kind: &str) -> Result<RowAt> {
        self.screen_add_new_file(edit, column, || self.add_file_as(id, from, kind))
    }
    fn screen_add_new_file(&self, mut edit: ScreenEdit, column: &str, add: impl FnOnce() -> Result<NewFile>) -> Result<RowAt> {
        let c = self.0.shared.tables.to_write(edit.table())?.column(column)?;
        if !c.file {
            return Err(Error::new("column.no_file", format!("{column} is not for a file.")));
        }
        // Do not leave an encrypted file behind when the requested column cannot hold one.
        let new = add()?;
        let result = edit.set(column, json!(new.id)).and_then(|_| {
            self.edit(|tx| {
                let at = tx.screen_edit(&edit)?;
                note_file(tx, &new, &at).map(|_| at)
            })
        });
        if result.is_err() {
            self.drop_file(new);
        }
        result
    }

    /// Files that the server does not have yet. Deleting the row, or putting another file there, removes one.
    pub fn uploads(&self) -> Result<Vec<Upload>> {
        let now = lock(&self.0.uploading.now).as_ref().map(|(f, sent)| (f.clone(), sent.load(Relaxed)));
        let show = |w: Waiting| {
            let sent = now.as_ref().filter(|n| n.0 == w.file).map(|n| n.1);
            let state = match &*w.code {
                _ if sent.is_some() => UploadState::Uploading,
                "" => UploadState::Waiting,
                "storage_full" => UploadState::NoSpace,
                _ => UploadState::Failed,
            };
            let error = (!w.code.is_empty()).then(|| Error::new(w.code, w.message));
            Ok(Upload {
                file: w.file.parse().map_err(Error::internal)?,
                at: w.at,
                kind: w.kind,
                size: w.size,
                sent: sent.unwrap_or(0),
                state,
                error,
            })
        };
        let gone = |w: &Waiting| self.0.with_db(|db| self.0.all_rows(db.device.conn()).has_file(&w.at, &w.file)).is_ok_and(|there| !there);
        self.0.waiting_files()?.into_iter().filter(|w| !gone(w)).map(show).collect()
    }
    /// Tries one again that failed or has no space.
    pub fn retry_upload(&self, file: FileId) -> Result<()> {
        self.0.set_problem(&file.to_string(), None)?;
        self.0.count_files()?;
        lock(&self.0.uploading.later).remove(&file.to_string());
        self.0.signals.upload.notify_one();
        Ok(())
    }

    /// Removes downloaded cached bytes only. Local uploads are never evicted by this operation.
    pub fn clear_download_cache(&self) -> Result<()> {
        self.0.with_db(|db| {
            let c = db.device.conn();
            let tx = c.unchecked_transaction().map_err(Error::internal)?;
            let names = tx
                .prepare("SELECT name FROM _client_kept")
                .map_err(Error::internal)?
                .query_map([], |r| r.get::<_, String>(0))
                .map_err(Error::internal)?
                .collect::<rusqlite::Result<Vec<_>>>()
                .map_err(Error::internal)?;
            tx.execute("DELETE FROM _client_kept", []).map_err(Error::internal)?;
            tx.commit().map_err(Error::internal)?;
            for name in names {
                let _ = fs::remove_file(self.0.file(&name));
            }
            Ok(())
        })
    }
    /// Number of bytes in downloaded cache. Unsent uploads are deliberately excluded.
    pub fn download_cache_bytes(&self) -> Result<u64> {
        self.0.with_db(|db| {
            db.device
                .conn()
                .query_row("SELECT coalesce(sum(size), 0) FROM _client_kept", [], |r| r.get::<_, i64>(0))
                .map(|n| n.max(0) as u64)
                .map_err(Error::internal)
        })
    }
    /// File ids currently attached to a checked row, and their cached download sizes.
    pub fn cached_files(&self, at: &RowAt) -> Result<Vec<CachedFile>> {
        self.0.with_db(|db| {
            let c = db.device.conn();
            let table = self.0.shared.tables.get(&at.table)?;
            let files = table.file_columns();
            if files.is_empty() {
                return Ok(vec![]);
            }
            let columns = files.iter().map(|name| format!("r.{name}")).collect::<Vec<_>>().join(", ");
            let keys = table.key(&at.key)?;
            let mut q = c
                .prepare_cached(&format!("SELECT {columns} FROM {} r WHERE {}", table.name, table.ids_sql("r.")))
                .map_err(Error::internal)?;
            let ids = q
                .query_row(rusqlite::params_from_iter(keys.iter().map(to_sql)), |r| {
                    (0..files.len()).map(|n| r.get::<_, Option<String>>(n)).collect::<rusqlite::Result<Vec<_>>>()
                })
                .optional()
                .map_err(Error::internal)?
                .unwrap_or_default()
                .into_iter()
                .flatten();
            let mut files = Vec::new();
            for id in ids {
                let file = id.parse().map_err(Error::internal)?;
                let kept = c
                    .query_row("SELECT size, kind FROM _client_kept WHERE file = ?1", [&id], |r| {
                        Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))
                    })
                    .optional()
                    .map_err(Error::internal)?;
                if let Some((size, kind)) = kept {
                    files.push(CachedFile { id: file, size: size.max(0) as u64, kind });
                }
            }
            Ok(files)
        })
    }

    pub async fn asset_bytes(&self, url: &str, max: usize) -> Result<(Vec<u8>, String)> {
        self.0.shared.http.asset_bytes(url, max).await
    }

    /// Opens an application-owned encrypted file. The path is confined to this workspace.
    pub fn read_private(&self, id: &str) -> Result<Option<OpenFile>> {
        let path = private_file(&self.0.folder.join("files"), id, "private")?;
        if !path.is_file() {
            return Ok(None);
        }
        OpenFile::open(&self.0.database_key, id, &path, "application/octet-stream").map(Some)
    }
    /// Runs `write` and applies an optional encrypted payload in one SQLCipher transaction.
    /// `None` deletes the application-owned payload. A failed write restores the previous bytes.
    pub fn private_transaction<T>(&self, id: &str, content: Option<&[u8]>, write: impl FnOnce(&Tx) -> Result<T>) -> Result<T> {
        let root = self.0.folder.join("files");
        fs::create_dir_all(&root).map_err(disk)?;
        let path = private_file(&root, id, "private")?;
        let part = private_file(&root, &format!("{}.{}", id, FileId::new()), "private")?;
        let backup = private_file(&root, &format!("{}.{}", id, FileId::new()), "backup")?;
        if let Some(content) = content {
            let mut sealed = Sealer::new(&self.0.database_key, id, &part)?;
            sealed.write(content)?;
            sealed.finish()?;
            let mut checked = OpenFile::open(&self.0.database_key, id, &part, "application/octet-stream")?;
            let mut decoded = Vec::new();
            checked.read_to_end(&mut decoded).map_err(|_| Error::new("file.lost", "The encrypted file did not round-trip."))?;
            if decoded != content {
                let _ = fs::remove_file(part);
                return Err(Error::internal("The encrypted file did not round-trip."));
            }
        }
        let result = self.0.edit(|tx| {
            let value = write(tx)?;
            if content.is_some() {
                tx.set_note(&format!("private.{id}"), Some("1"))?;
            } else {
                tx.set_note(&format!("private.{id}"), None)?;
            }
            let had_old = path.exists();
            if had_old {
                fs::rename(&path, &backup).map_err(disk)?;
            }
            let apply = (|| {
                if content.is_some() {
                    fs::rename(&part, &path).map_err(disk)?;
                }
                save_folder(&root).map_err(disk)
            })();
            if let Err(error) = apply {
                if had_old {
                    let _ = fs::rename(&backup, &path);
                }
                return Err(error);
            }
            Ok(value)
        });
        if result.is_err() {
            let _ = fs::rename(&backup, &path);
        }
        let _ = fs::remove_file(&part);
        let _ = fs::remove_file(&backup);
        result
    }

    /// Removes one application-owned encrypted file and synchronizes the directory entry.
    pub fn delete_private(&self, id: &str) -> Result<()> {
        let path = private_file(&self.0.folder.join("files"), id, "private")?;
        match fs::remove_file(path) {
            Ok(()) => save_folder(&self.0.folder.join("files")).map_err(disk),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(disk(e)),
        }
    }

    /// Opens a file of a row. What is not on the device is fetched first, and kept until there is no more room
    /// for it ([`Settings::keep_files`](crate::Settings::keep_files)). A file that still waits to be sent opens
    /// too, always as the original. So does a smaller version without a network, if the original is here.
    pub async fn open_file(&self, at: &RowAt, file: FileId, version: FileVersion) -> Result<OpenFile> {
        let (me, at, id) = (self.0.clone(), at.clone(), file.to_string());
        let (row, name) = (at.clone(), version.name(&id));
        let (inner, file_id, full) = (me.clone(), id.clone(), name.clone());
        let found = blocking(move || {
            if !inner.with_db(|db| inner.all_rows(db.device.conn()).has_file(&row, &file_id))? {
                return Err(not_found());
            }
            inner.open_kept(&file_id, &full)
        })
        .await?;
        if let Some(f) = found {
            return Ok(f);
        }
        let image = match version {
            FileVersion::Original => Json::Null,
            v => json!(v),
        };
        let ask = json!({ "table": at.table, "key": at.key, "file": id, "name": id, "image": image });
        let fetched = async {
            let link: String = me.call_kernel("kernel.file.download_link", ask).await?;
            me.fetch(&link, id.clone(), name, at).await
        };
        match fetched.await {
            Err(e) if e.code == UNREACHABLE && version != FileVersion::Original => {
                let me = me.clone();
                blocking(move || me.open_kept(&id, &id)).await?.ok_or(e)
            }
            r => r,
        }
    }
}

impl Inner {
    fn file(&self, name: &str) -> PathBuf {
        self.folder.join("files").join(name)
    }
    /// Lists application-owned notes by their unprefixed name.
    pub fn notes(&self, prefix: &str) -> Result<Vec<(String, String)>> {
        self.with_db(|db| {
            let c = db.device.conn();
            let prefix = format!("app.{prefix}");
            let mut q =
                c.prepare("SELECT name, value FROM _client_note WHERE name >= ?1 AND name < ?2 ORDER BY name").map_err(Error::internal)?;
            let end = format!("{prefix}\u{10ffff}");
            let rows = q
                .query_map([prefix.clone(), end], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
                .map_err(Error::internal)?
                .collect::<rusqlite::Result<Vec<_>>>()
                .map_err(Error::internal)?;
            Ok(rows.into_iter().map(|(name, value)| (name.trim_start_matches("app.").to_owned(), value)).collect())
        })
    }
    pub fn files_to_send(&self) -> Result<Vec<String>> {
        Ok(self.waiting_files()?.into_iter().map(|w| w.file).collect())
    }
    fn waiting_files(&self) -> Result<Vec<Waiting>> {
        self.with_db(|db| {
            let mut q = db
                .device
                .conn()
                .prepare_cached("SELECT file, tbl, key, kind, size, code, message FROM _client_upload ORDER BY file")
                .map_err(Error::internal)?;
            let read = |r: &rusqlite::Row| {
                let key = serde_json::from_str(&r.get::<_, String>(2)?).unwrap_or_default();
                Ok(Waiting {
                    file: r.get(0)?,
                    at: RowAt { table: r.get(1)?, key },
                    kind: r.get(3)?,
                    size: r.get::<_, i64>(4)? as u64,
                    code: r.get(5)?,
                    message: r.get(6)?,
                })
            };
            let all = q.query_map([], read).map_err(Error::internal)?;
            all.collect::<rusqlite::Result<_>>().map_err(Error::internal)
        })
    }
    fn set_problem(&self, file: &str, e: Option<&Error>) -> Result<()> {
        let (code, message) = e.map_or(("", ""), |e| (&*e.code, &*e.message));
        self.with_db(|db| {
            db.device
                .conn()
                .execute("UPDATE _client_upload SET code = ?2, message = ?3 WHERE file = ?1", [file, code, message])
                .map(|_| ())
                .map_err(Error::internal)
        })
    }

    pub fn count_files(&self) -> Result<()> {
        let q = "SELECT count(*), coalesce(sum(code = ''), 0), coalesce(sum(code = 'storage_full'), 0) FROM _client_upload";
        let (all, new, no_space): (u32, u32, u32) =
            self.with_db(|db| db.device.conn().query_row(q, [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(Error::internal))?;
        self.set_state(|s| (s.files_waiting, s.files_no_space, s.files_failed) = (new + no_space, no_space, all - new - no_space));
        Ok(())
    }
    /// Some rows with files have changed.
    pub fn files_changed(&self, tables: &BTreeSet<String>) {
        if tables.iter().any(|t| self.shared.tables.has_files(t)) {
            self.uploading.changed.store(true, Relaxed);
            self.signals.upload.notify_one();
        }
    }
    /// Removes files whose row is gone or has another file.
    pub fn clean_files(&self) -> Result<()> {
        self.with_db(|db| {
            let c = db.device.conn();
            for (table, name) in [("_client_upload", "file"), ("_client_kept", "name")] {
                let all: Vec<(String, String, RowAt)> = {
                    let mut q = c.prepare_cached(&format!("SELECT {name}, file, tbl, key FROM {table}")).map_err(Error::internal)?;
                    let read = |r: &rusqlite::Row| {
                        Ok((
                            r.get(0)?,
                            r.get(1)?,
                            RowAt { table: r.get(2)?, key: serde_json::from_str(&r.get::<_, String>(3)?).unwrap_or_default() },
                        ))
                    };
                    let all = q.query_map([], read).map_err(Error::internal)?;
                    all.collect::<rusqlite::Result<_>>().map_err(Error::internal)?
                };
                for (name_of_file, file, at) in all {
                    // An id of the wrong form means that the table is no longer what it was.
                    if !self.all_rows(c).has_file(&at, &file).unwrap_or(false) {
                        c.execute(&format!("DELETE FROM {table} WHERE {name} = ?1"), [&name_of_file]).map_err(Error::internal)?;
                        let _ = fs::remove_file(self.file(&name_of_file));
                    }
                }
            }
            Ok(())
        })?;
        self.count_files()
    }
    /// Removes what belongs to nothing, e.g. half of a download. Only at the start: later, it may be a file that
    /// is just being written.
    pub fn sweep_files(&self) -> Result<()> {
        // Before `with_db`: both take the same lock.
        let private: HashSet<String> =
            self.notes("private.")?.into_iter().map(|(name, _)| format!("{}-private", name.trim_start_matches("private."))).collect();
        let known: HashSet<String> = self.with_db(|db| {
            let mut q =
                db.device.conn().prepare("SELECT file FROM _client_upload UNION SELECT name FROM _client_kept").map_err(Error::internal)?;
            let all = q.query_map([], |r| r.get(0)).map_err(Error::internal)?;
            all.collect::<rusqlite::Result<_>>().map_err(Error::internal)
        })?;
        for entry in fs::read_dir(self.folder.join("files")).map_err(disk)? {
            let entry = entry.map_err(disk)?;
            let name = entry.file_name();
            if !name.to_str().is_some_and(|n| known.contains(n) || private.contains(n) || n.ends_with("-backup")) {
                fs::remove_file(entry.path()).map_err(disk)?;
            }
        }
        Ok(())
    }

    /// None if it has to be fetched.
    fn open_kept(&self, file: &str, name: &str) -> Result<Option<OpenFile>> {
        let kind = self.with_db(|db| {
            use rusqlite::OptionalExtension;
            let c = db.device.conn();
            let q = "UPDATE _client_kept SET used = (SELECT max(used) + 1 FROM _client_kept) WHERE name = ?1 RETURNING kind";
            let kept = c.query_row(q, [name], |r| r.get::<_, String>(0)).optional().map_err(Error::internal)?;
            let own = || {
                c.query_row("SELECT kind FROM _client_upload WHERE file = ?1", [file], |r| r.get::<_, String>(0))
                    .optional()
                    .map_err(Error::internal)
            };
            Ok(match kept {
                Some(kind) => Some((name, kind)),
                None => own()?.map(|kind| (file, kind)),
            })
        })?;
        let Some((name, kind)) = kind else { return Ok(None) };
        match OpenFile::open(&self.database_key, name, &self.file(name), &kind) {
            Ok(f) => Ok(Some(f)),
            // Gone or damaged. The server has it, unless it is one that still has to be sent.
            Err(e) => {
                tracing::warn!(detail = e.detail, "a file is fetched again");
                Ok(None)
            }
        }
    }

    async fn fetch(self: &Arc<Self>, link: &str, file: String, name: String, at: RowAt) -> Result<OpenFile> {
        let mut from = self.shared.http.get(link).await?;
        let kind = from.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("application/octet-stream").to_string();
        let part = self.file(&format!("{name}.{}", FileId::new()));
        let (to, mut pieces) = mpsc::channel::<Option<Bytes>>(8);
        let (key, sealed_as, path) = (self.database_key, name.clone(), part.clone());
        let write = blocking(move || {
            let mut copy = || {
                let mut s = Sealer::new(&key, &sealed_as, &path)?;
                loop {
                    match pieces.blocking_recv() {
                        Some(Some(bytes)) => s.write(&bytes)?,
                        Some(None) => return s.finish(),
                        // Whoever wanted it is gone, or the connection.
                        None => return Err(Error::new(UNREACHABLE, "The file did not arrive completely.")),
                    }
                }
            };
            copy().inspect_err(|_| drop(fs::remove_file(&path)))
        });
        let send = async move {
            // If the disk is full, `write` says so.
            while let Some(bytes) = next_bytes(&mut from).await? {
                if to.send(Some(bytes)).await.is_err() {
                    return Ok(());
                }
            }
            let _ = to.send(None).await;
            Ok::<_, Error>(())
        };
        let (sent, written) = tokio::join!(send, write);
        sent?;
        let size = written?;
        let me = self.clone();
        blocking(move || {
            let result = me.keep(&part, &file, &name, &at, &kind, size);
            let _ = fs::remove_file(&part);
            result
        })
        .await
    }
    fn keep(&self, part: &std::path::Path, file: &str, name: &str, at: &RowAt, kind: &str, size: u64) -> Result<OpenFile> {
        let open = self.with_db(|db| {
            // The row may be gone by now.
            if !self.all_rows(db.device.conn()).has_file(at, file)? {
                return Err(not_found());
            }
            fs::rename(part, self.file(name)).map_err(disk)?;
            self.note_kept(db.device.conn(), name, file, at, kind, size)?;
            OpenFile::open(&self.database_key, name, &self.file(name), kind)
        })?;
        self.make_room()?;
        Ok(open)
    }
    fn note_kept(&self, c: &rusqlite::Connection, name: &str, file: &str, at: &RowAt, kind: &str, size: u64) -> Result<()> {
        let key = serde_json::to_string(&at.key).map_err(Error::internal)?;
        let q = "INSERT OR REPLACE INTO _client_kept VALUES(?1, ?2, ?3, ?4, ?5, ?6, (SELECT coalesce(max(used), 0) + 1 FROM _client_kept))";
        c.execute(q, (name, file, &at.table, key, kind, size as i64)).map(|_| ()).map_err(Error::internal)
    }
    /// Removes those that were not opened for the longest time. One that is open stays readable.
    fn make_room(&self) -> Result<()> {
        self.with_db(|db| {
            let c = db.device.conn();
            loop {
                let (total, oldest): (i64, Option<String>) = c
                    .query_row(
                        "SELECT coalesce(sum(size), 0), (SELECT name FROM _client_kept ORDER BY used LIMIT 1) FROM _client_kept",
                        [],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .map_err(Error::internal)?;
                match oldest {
                    Some(name) if total as u64 > self.shared.keep_files => {
                        c.execute("DELETE FROM _client_kept WHERE name = ?1", [&name]).map_err(Error::internal)?;
                        let _ = fs::remove_file(self.file(&name));
                    }
                    _ => return Ok(()),
                }
            }
        })
    }

    // ---- sending ----

    pub async fn file_loop(self: &Arc<Self>) {
        loop {
            let next = *lock(&self.uploading.next);
            let time = async {
                match next {
                    Some(at) => sleep_until(at).await,
                    None => std::future::pending().await,
                }
            };
            tokio::select! {
                _ = self.signals.upload.notified() => {}
                _ = time => {}
            }
            if let Err(e) = self.send_files(false).await {
                tracing::error!(detail = e.detail, "files cannot be sent: {e}");
                sleep(Duration::from_secs(60)).await;
            }
        }
    }
    /// Sends what waits, one after the other. `all` also those that failed a moment ago.
    pub async fn send_files(self: &Arc<Self>, all: bool) -> Result<()> {
        let _one = self.uploading.one_at_a_time.lock().await;
        if all {
            self.uploading.try_all();
        }
        let me = self.clone();
        let waiting = blocking(move || {
            if me.uploading.changed.swap(false, Relaxed) {
                me.clean_files().inspect_err(|_| me.uploading.changed.store(true, Relaxed))?;
            }
            let ready = lock(&me.uploading.ready).clone();
            Ok(me.waiting_files()?.into_iter().filter(|w| ready.contains(&w.file)).collect::<Vec<_>>())
        })
        .await?;
        lock(&self.uploading.later).retain(|f, _| f == ALL || waiting.iter().any(|w| w.file == *f));
        // Those that failed least come first, so that one that never arrives does not stop the others.
        let mut waiting = waiting;
        let failures = lock(&self.uploading.later).clone();
        waiting.sort_by_key(|w| failures.get(&w.file).map_or(0, |l| l.0));
        let result = self.send_each(&waiting).await;
        let later = lock(&self.uploading.later);
        let all = later.get(ALL).map(|l| l.1);
        let refused = |w: &&Waiting| !w.code.is_empty() && w.code != "storage_full";
        let when = |w: &Waiting| later.get(&w.file).map(|l| l.1).max(all);
        *lock(&self.uploading.next) = waiting.iter().filter(|w| !refused(w)).filter_map(when).min();
        result
    }
    async fn send_each(self: &Arc<Self>, waiting: &[Waiting]) -> Result<()> {
        for w in waiting {
            if lock(&self.uploading.later).get(ALL).is_some_and(|l| l.1 > Instant::now()) {
                return Ok(());
            }
            let refused = !w.code.is_empty() && w.code != "storage_full";
            if refused || lock(&self.uploading.later).get(&w.file).is_some_and(|l| l.1 > Instant::now()) {
                continue;
            }
            // The row may have been deleted meanwhile. That starts the clean-up.
            let (me, at, file) = (self.clone(), w.at.clone(), w.file.clone());
            if !blocking(move || me.with_db(|db| me.all_rows(db.device.conn()).has_file(&at, &file))).await? {
                lock(&self.uploading.later).remove(&w.file);
                continue;
            }
            let again = self.uploading.again.load(Relaxed);
            let sent = Arc::new(AtomicU64::new(0));
            let _now = Now::set(&self.uploading, &w.file, &sent);
            let result = tokio::select! {
                r = self.send_file(w, &sent) => r,
                // At once again with the new one, but after those that did not fail as often.
                _ = self.signals.network.notified() => {
                    lock(&self.uploading.later).entry(w.file.clone()).and_modify(|l| l.0 += 1).or_insert((1, Instant::now()));
                    self.signals.upload.notify_one();
                    return Ok(());
                }
            };
            drop(_now);
            let (me, w) = (self.clone(), w.clone());
            blocking(move || {
                match result {
                    Ok(()) => me.sent(&w)?,
                    Err(e) => me.not_sent(&w, e, again)?,
                }
                me.count_files()
            })
            .await?;
        }
        Ok(())
    }
    async fn send_file(self: &Arc<Self>, w: &Waiting, sent: &Arc<AtomicU64>) -> Result<()> {
        let of = json!({ "table": w.at.table, "key": w.at.key, "file": w.file });
        let mut ask = of.clone();
        (ask["size"], ask["kind"]) = (w.size.into(), w.kind.clone().into());
        let link: UploadLink = match self.call_kernel("kernel.file.upload_link", ask).await {
            Ok(link) => link,
            // The reply to `finish` was lost.
            Err(e) if e.code == "file.already_uploaded" => return Ok(()),
            Err(e) => return Err(e),
        };
        let (key, path, name) = (self.database_key, self.file(&w.file), w.file.clone());
        let file = blocking(move || OpenFile::open(&key, &name, &path, "").map_err(|e| lost(e.detail))).await?;
        let kind = file.kind.clone();
        let (count, damaged) = (sent.clone(), Arc::new(AtomicBool::new(false)));
        let broken = damaged.clone();
        let pieces = futures_util::stream::try_unfold(file, move |mut f| {
            let (count, broken) = (count.clone(), broken.clone());
            async move {
                let read = move || {
                    let mut piece = vec![0; PIECE];
                    let n = f.read(&mut piece).map_err(disk)?;
                    piece.truncate(n);
                    Ok((piece, f))
                };
                let (piece, f) = blocking(read).await.inspect_err(|_| broken.store(true, Relaxed))?;
                count.fetch_add(piece.len() as u64, Relaxed);
                Ok::<_, Error>((!piece.is_empty()).then(|| (Bytes::from(piece), f)))
            }
        });
        let stuck = async {
            let (mut at, mut since) = (0, Instant::now());
            while since.elapsed() < STUCK {
                sleep(Duration::from_secs(5)).await;
                let now = sent.load(Relaxed);
                if now != at {
                    (at, since) = (now, Instant::now());
                }
            }
        };
        // The object store signs Content-Type too, so do not send the generic
        // streaming default when the reservation used the attachment's MIME type.
        let status = tokio::select! {
            s = self.shared.http.put(&link.url, &link.headers, reqwest::Body::wrap_stream(pieces), &kind) => match s {
                Err(_) if damaged.load(Relaxed) => return Err(lost(None)),
                s => s?,
            },
            _ = stuck => return Err(Error::new(UNREACHABLE, "The file storage does not answer.")),
        };
        // 412: it is there already, because only the reply was lost last time. `finish` checks that.
        if !status.is_success() && status != reqwest::StatusCode::PRECONDITION_FAILED {
            return Err(Error {
                detail: Some(format!("the file storage says {status}")),
                ..Error::new(FAILED, "The file could not be sent.")
            });
        }
        self.call_kernel::<()>("kernel.file.finish", of).await
    }
    /// It stays on the device like one that was opened.
    fn sent(&self, w: &Waiting) -> Result<()> {
        self.with_db(|db| {
            let tx = db.device.conn().unchecked_transaction().map_err(Error::internal)?;
            if tx.execute("DELETE FROM _client_upload WHERE file = ?1", [&w.file]).map_err(Error::internal)? > 0 {
                self.note_kept(&tx, &w.file, &w.file, &w.at, &w.kind, w.size)?;
            }
            tx.commit().map_err(Error::internal)
        })?;
        lock(&self.uploading.later).retain(|f, _| f != ALL && *f != w.file);
        self.make_room()
    }
    /// `again` is the count from when it began. If the network has changed since then, nothing has to wait.
    fn not_sent(&self, w: &Waiting, e: Error, again: u64) -> Result<()> {
        // All others mean that the server does not want this file.
        let passes = [
            UNREACHABLE,
            WRONG_CERTIFICATE,
            FAILED,
            "method_not_found",
            "internal",
            "timeout",
            "too_many_requests",
            "not_found",
            "plugin_disabled",
            "server.stopping",
            "file.not_uploaded",
            "user.disabled",
        ];
        let passes = passes.contains(&&*e.code) || e.code.starts_with("key.") || e.code.starts_with("workspace.");
        tracing::debug!(file = w.file, code = %e.code, detail = e.detail, "a file was not sent: {e}");
        self.set_problem(&w.file, Some(&e).filter(|_| !passes))?;
        let mut later = lock(&self.uploading.later);
        if [UNREACHABLE, WRONG_CERTIFICATE, "too_many_requests", "server.stopping"].contains(&&*e.code) {
            let failures = later.get(ALL).map_or(1, |l| l.0 + 1);
            let wait = pause(self.shared.timing.waits.after_failure, failures).max(e.wait());
            later.insert(ALL.into(), (failures, Instant::now() + wait));
        } else {
            later.remove(ALL);
        }
        if passes || e.code == "storage_full" {
            let failures = later.get(&w.file).map_or(1, |l| l.0 + 1);
            let wait = if passes { pause(self.shared.timing.waits.after_failure, failures) } else { NO_SPACE_WAIT };
            later.insert(w.file.clone(), (failures, Instant::now() + wait));
        } else {
            later.remove(&w.file);
        }
        if self.uploading.again.load(Relaxed) != again {
            later.remove(ALL);
            later.values_mut().for_each(|l| l.1 = Instant::now());
        }
        Ok(())
    }
}

/// Shows which file is being sent, until it is dropped.
struct Now<'a>(&'a Uploading);
impl<'a> Now<'a> {
    fn set(u: &'a Uploading, file: &str, sent: &Arc<AtomicU64>) -> Self {
        *lock(&u.now) = Some((file.into(), sent.clone()));
        Now(u)
    }
}
impl Drop for Now<'_> {
    fn drop(&mut self) {
        *lock(&self.0.now) = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Client, MemorySecrets, Settings, homes::Home, workspace::Inner};
    use twodb_contract::Id;

    #[tokio::test]
    async fn private_payloads_are_encrypted_and_roll_back_with_the_database() {
        let folder = tempfile::tempdir().unwrap();
        let c = Client::open(Settings::new(folder.path(), Arc::new(MemorySecrets::default()), "twodb://signed-in")).await.unwrap();
        let me = Inner::open(c.shared(), Home::new("http://localhost:1", Id::new(), Id::new(), 0)).unwrap();
        let w = Workspace(me.clone());
        w.private_transaction("draft-1", Some(b"private text that must not be plaintext"), |tx| tx.set_note("test.draft", Some("bound")))
            .unwrap();
        let mut file = w.read_private("draft-1").unwrap().unwrap();
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes).unwrap();
        assert_eq!(bytes, b"private text that must not be plaintext");
        assert_eq!(w.read(|r| r.note("test.draft")).unwrap().as_deref(), Some("bound"));
        assert_eq!(w.read(|r| r.note("private.draft-1")).unwrap().as_deref(), Some("1"));
        let raw = std::fs::read(me.folder.join("files/draft-1-private")).unwrap();
        assert!(!String::from_utf8_lossy(&raw).contains("private text"));
        assert!(
            w.private_transaction("draft-1", Some(b"must not replace"), |_tx| Err::<(), _>(Error::new("test.refused", "rollback")))
                .is_err()
        );
        let mut old = w.read_private("draft-1").unwrap().unwrap();
        let mut bytes = Vec::new();
        old.read_to_end(&mut bytes).unwrap();
        assert_eq!(bytes, b"private text that must not be plaintext");
        w.private_transaction("draft-1", None, |tx| tx.set_note("test.draft", None)).unwrap();
        assert!(w.read_private("draft-1").unwrap().is_none());
        assert!(w.read_private("../outside").is_err());
        c.close();
    }

    /// The network may change between a failure and the moment it is noted. Nobody would try again for long.
    #[tokio::test]
    async fn a_failure_from_before_the_network_changed() {
        let folder = tempfile::tempdir().unwrap();
        let c = Client::open(Settings::new(folder.path(), Arc::new(MemorySecrets::default()), "twodb://signed-in")).await.unwrap();
        let me = Inner::open(c.shared(), Home::new("http://localhost:1", Id::new(), Id::new(), 0)).unwrap();
        let w = Waiting {
            file: "a".into(),
            at: RowAt { table: "x".into(), key: vec![] },
            kind: String::new(),
            size: 0,
            code: String::new(),
            message: String::new(),
        };
        let waits = |f: &str| lock(&me.uploading.later).get(f).is_some_and(|l| l.1 > Instant::now());
        let began = me.uploading.again.load(Relaxed);
        me.not_sent(&w, Error::new(UNREACHABLE, ""), began).unwrap();
        assert!(waits(ALL) && waits("a"));
        me.uploading.try_all();
        assert!(!waits(ALL) && !waits("a"));
        me.not_sent(&w, Error::new(UNREACHABLE, ""), began).unwrap();
        assert!(!waits(ALL) && !waits("a"));
        assert_eq!(lock(&me.uploading.later)["a"].0, 2, "but it comes after the others");

        // A full workspace is not asked again after every sync. The other files go on.
        let now = me.uploading.again.load(Relaxed);
        me.not_sent(&w, Error::new("storage_full", ""), now).unwrap();
        assert!(!waits(ALL) && lock(&me.uploading.later)["a"].1 > Instant::now() + NO_SPACE_WAIT / 2);
        // One that is refused does not come back by itself.
        me.not_sent(&w, Error::new("file.too_large", ""), now).unwrap();
        assert!(lock(&me.uploading.later).is_empty());
    }
}
