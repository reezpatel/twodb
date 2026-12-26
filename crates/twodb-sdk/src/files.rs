//! The files of a plugin. The bytes are in the storage; `_kernel_file` says what belongs to whom.
use crate::{
    Error, FileId, Key, PluginInfo, Result, Row, TableInfo, UploadLink, Value,
    db::{RawTx, not_found, one, raw_tx, to_sql},
    not_uploaded,
    runtime::{Context, Storage},
};
use rusqlite::params_from_iter;
use std::{marker::PhantomData, sync::Arc};

const UPLOAD_SECONDS: u64 = 15 * 60;
const DOWNLOAD_SECONDS: u64 = 5 * 60;
const LARGEST_READ: u64 = 64 << 20;

/// See [`Cx::files`](crate::Cx::files).
///
/// First save the row with a new [`FileId`], then upload. Every function takes the row the file
/// belongs to, and gives `not_found` if the user may not see that row.
pub struct Files<P> {
    raw: RawFiles,
    plugin: PhantomData<P>,
}

/// The same for a table that is only known by its description.
pub struct RawFiles {
    context: Context,
    unfiltered: bool,
}

/// How large a small version of an image is, in both directions.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageSize {
    /// 320 pixels, for lists.
    Small = 320,
    /// 1600 pixels, for a full screen.
    Large = 1600,
}
/// Small versions are next to the file, with one of these endings.
pub(crate) fn version(key: &str, side: u32, png: bool) -> String {
    format!("{key}@{side}.{}", if png { "png" } else { "jpg" })
}

/// What is known about a file.
#[derive(Debug, Clone, PartialEq)]
struct Stored {
    kind: String,
    size: u64,
    stored: bool,
}

pub(crate) fn storage_key(workspace: impl std::fmt::Display, plugin: &str, id: FileId) -> String {
    format!("{workspace}/{plugin}/{id}")
}

impl<P: PluginInfo> Files<P> {
    pub(crate) fn new(context: Context) -> Self {
        Files { raw: RawFiles::new(context), plugin: PhantomData }
    }
    /// Files of all rows, no matter who may see them. For the server's own work, such as storing
    /// attachments of new mail. The reason goes to the log.
    pub fn unfiltered(mut self, reason: &'static str) -> Self {
        tracing::info!(plugin = P::MANIFEST.id, reason, "files of all rows are used");
        self.raw.unfiltered = true;
        self
    }

    /// Lets the app upload the file straight to the storage, within 15 minutes. `size` must be exact.
    /// `kind` is e.g. `image/png`. Afterwards the app should call a method that calls
    /// [`finish`](Self::finish).
    ///
    /// Apps upload the files of synced tables by themselves, so only other tables need this.
    pub async fn upload_link<R: Row<Contract = P::Contract>>(&self, row: &R, id: FileId, size: u64, kind: &str) -> Result<UploadLink> {
        self.raw.upload_link(&R::info(), row.key().values(), id, size, kind).await
    }

    /// Checks that the file has arrived. `file.not_uploaded` if not.
    pub async fn finish<R: Row<Contract = P::Contract>>(&self, row: &R, id: FileId) -> Result<()> {
        self.raw.finish(&R::info(), row.key().values(), id).await
    }

    /// Lets the app download the file for 5 minutes. `name` is what it is called when saved.
    pub async fn download_link<R: Row<Contract = P::Contract>>(&self, row: &R, id: FileId, name: &str) -> Result<String> {
        self.raw.download_link(&R::info(), row.key().values(), id, name).await
    }

    /// Like [`download_link`](Self::download_link), for a smaller version of a JPEG, PNG, WebP or GIF. It
    /// is made when it is needed for the first time. `file.not_an_image` if that is not possible.
    pub async fn image_link<R: Row<Contract = P::Contract>>(&self, row: &R, id: FileId, size: ImageSize) -> Result<String> {
        self.raw.image_link(&R::info(), row.key().values(), id, size).await
    }

    /// Stores a file the server has itself, e.g. an attachment of a new mail.
    pub async fn save<R: Row<Contract = P::Contract>>(&self, row: &R, id: FileId, kind: &str, bytes: Vec<u8>) -> Result<()> {
        let (storage, size, t) = (self.raw.storage()?, bytes.len() as u64, R::info());
        self.raw.reserve(&t, row.key().values(), id, size, kind).await?;
        storage.put(&self.raw.key(&t, id), bytes).await?;
        self.raw.mark(id, size).await
    }
    /// Store a known-length stream without loading the whole object into memory.
    pub async fn save_stream<R: Row<Contract = P::Contract>>(
        &self,
        row: &R,
        id: FileId,
        kind: &str,
        size: u64,
        bytes: crate::runtime::StoredStream,
    ) -> Result<()> {
        let (storage, t) = (self.raw.storage()?, R::info());
        self.raw.reserve(&t, row.key().values(), id, size, kind).await?;
        storage.put_stream(&self.raw.key(&t, id), size, bytes).await?;
        self.raw.mark(id, size).await
    }
    /// Reads a file of up to 64 MB into memory.
    pub async fn read<R: Row<Contract = P::Contract>>(&self, row: &R, id: FileId) -> Result<Vec<u8>> {
        self.raw.read(&R::info(), row.key().values(), id).await
    }
    /// Streams a stored file with the same row access check as `download_link`.
    pub async fn stream<R: Row<Contract = P::Contract>>(
        &self,
        row: &R,
        id: FileId,
        range: Option<(u64, Option<u64>)>,
    ) -> Result<crate::runtime::StoredStream> {
        self.raw.arrived(&R::info(), row.key().values(), id).await?;
        self.raw.storage()?.stream(&self.raw.key(&R::info(), id), range).await
    }

    /// Copy into a new file id already placed in `to`. Source visibility and destination ownership
    /// are checked, and the destination reservation participates in normal workspace limits.
    pub async fn copy<R: Row<Contract = P::Contract>>(&self, from_row: &R, from: FileId, to_row: &R, to: FileId) -> Result<()> {
        let (t, key) = (R::info(), to_row.key().values());
        let source = self.raw.arrived(&t, from_row.key().values(), from).await?;
        self.raw.reserve(&t, key, to, source.size, &source.kind).await?;
        let storage = self.raw.storage()?;
        storage.copy(&self.raw.key(&t, from), &self.raw.key(&t, to)).await?;
        self.raw.mark(to, source.size).await
    }
}
impl RawFiles {
    pub fn new(context: Context) -> Self {
        RawFiles { context, unfiltered: false }
    }
    fn storage(&self) -> Result<Arc<dyn Storage>> {
        self.context.host.storage().ok_or_else(|| Error::new("file.no_storage", "This server has no storage for files."))
    }
    fn key(&self, t: &TableInfo, id: FileId) -> String {
        storage_key(self.context.scope.workspace, t.plugin, id)
    }
    async fn reserve(&self, t: &TableInfo, key: Vec<Value>, id: FileId, size: u64, kind: &str) -> Result<()> {
        let kind = kind.to_ascii_lowercase();
        let letters = |c: char| c.is_ascii_alphanumeric() || "!#$&^_.+-/; =\"".contains(c);
        if !kind.contains('/') || kind.len() > 200 || !kind.chars().all(letters) {
            return Err(Error::new("file.kind_invalid", "The kind of file must look like \"image/png\"."));
        }
        let t = *t;
        raw_tx(&self.context, self.unfiltered, move |tx| tx.reserve(&t, &key, id, size, &kind)).await
    }

    pub async fn upload_link(&self, t: &TableInfo, key: Vec<Value>, id: FileId, size: u64, kind: &str) -> Result<UploadLink> {
        let storage = self.storage()?;
        self.reserve(t, key, id, size, kind).await?;
        storage.upload_link(&self.key(t, id), size, UPLOAD_SECONDS)
    }
    pub async fn finish(&self, t: &TableInfo, key: Vec<Value>, id: FileId) -> Result<()> {
        self.arrived(t, key, id).await.map(|_| ())
    }
    /// The file, if it belongs to this row and the user may see the row.
    async fn arrived(&self, t: &TableInfo, row: Vec<Value>, id: FileId) -> Result<Stored> {
        let table = *t;
        let file = raw_tx(&self.context, self.unfiltered, move |tx| tx.file(&table, &row, id)).await?;
        if file.stored {
            return Ok(file);
        }
        let (storage, key) = (self.storage()?, self.key(t, id));
        match storage.size(&key).await? {
            None => return Err(not_uploaded()),
            Some(size) if size != file.size => {
                // An older link had another size.
                storage.delete(&key).await?;
                return Err(not_uploaded());
            }
            Some(_) => {}
        }
        self.mark(id, file.size).await?;
        Ok(file)
    }
    async fn mark(&self, id: FileId, size: u64) -> Result<()> {
        raw_tx(&self.context, self.unfiltered, move |tx| {
            let sql = "UPDATE _kernel_file SET stored = 1, link_until = NULL WHERE id = ?1 AND size = ?2";
            tx.db.execute(sql, (id.to_string(), size as i64)).map(|_| ()).map_err(Error::internal)
        })
        .await
    }

    pub async fn download_link(&self, t: &TableInfo, key: Vec<Value>, id: FileId, name: &str) -> Result<String> {
        let file = self.arrived(t, key, id).await?;
        self.storage()?.download_link(&self.key(t, id), name, &file.kind, DOWNLOAD_SECONDS)
    }
    pub async fn image_link(&self, t: &TableInfo, row: Vec<Value>, id: FileId, size: ImageSize) -> Result<String> {
        self.arrived(t, row.clone(), id).await?;
        let (storage, key, side) = (self.storage()?, self.key(t, id), size as u32);
        let link =
            |png| storage.download_link(&version(&key, side, png), "image", if png { "image/png" } else { "image/jpeg" }, DOWNLOAD_SECONDS);
        for png in [false, true] {
            if storage.size(&version(&key, side, png)).await?.is_some() {
                return link(png);
            }
        }
        let (bytes, png) = self.context.host.shrink_image(self.read(t, row, id).await?, side).await?;
        storage.put(&version(&key, side, png), bytes).await?;
        link(png)
    }
    async fn read(&self, t: &TableInfo, key: Vec<Value>, id: FileId) -> Result<Vec<u8>> {
        let file = self.arrived(t, key, id).await?;
        if file.size > LARGEST_READ {
            return Err(Error::internal(format!("a file of {} bytes is too large to read into memory", file.size)));
        }
        self.storage()?.get(&self.key(t, id)).await
    }
}

impl RawTx<'_> {
    fn file(&self, t: &TableInfo, key: &[crate::Value], id: FileId) -> Result<Stored> {
        if self.get(t, key)?.is_none() {
            return Err(not_found());
        }
        let places: Vec<_> = t.file_columns().map(|c| format!("f.place = {}", t.file_place_sql("r", c))).collect();
        if places.is_empty() {
            return Err(Error::internal(format!("{} has no column of type FileId", t.full_name())));
        }
        let ids: Vec<_> = t.id_columns().map(|c| format!("r.{c} = ?")).collect();
        let sql = format!(
            "SELECT f.kind, f.size, f.stored FROM {} r, _kernel_file f WHERE {} AND f.id = ? AND f.deleted IS NULL AND ({})",
            t.full_name(),
            ids.join(" AND "),
            places.join(" OR ")
        );
        let values = key.iter().map(to_sql).chain([id.to_string().into()]);
        let read = |r: &rusqlite::Row| Ok(Stored { kind: r.get(0)?, size: r.get::<_, i64>(1)? as u64, stored: r.get(2)? });
        one(self.db, &sql, params_from_iter(values), read)?.ok_or_else(not_found)
    }

    /// Checks the limits and counts the file towards them, before anything is sent.
    fn reserve(&self, t: &TableInfo, key: &[crate::Value], id: FileId, size: u64, kind: &str) -> Result<()> {
        if self.file(t, key, id)?.stored {
            return Err(Error::new("file.already_uploaded", "This file has been uploaded already."));
        }
        // Uploading is a change of the row, although no column changes.
        let row = self.get(t, key)?;
        self.check(t, row.as_ref(), row.as_ref())?;
        let limits = self.context.host.file_limits();
        if size > limits.one_file {
            return Err(Error {
                data: Some(serde_json::json!({ "most": limits.one_file })),
                ..Error::new("file.too_large", "This file is too large.")
            });
        }
        let own = one(
            self.db,
            "SELECT CAST(value AS TEXT) FROM _kernel_kv WHERE plugin = 'kernel' AND secret = 0 AND key = 'file_limit'",
            [],
            |r| r.get::<_, String>(0),
        )?;
        let most = match own {
            Some(own) => Some(own.parse::<u64>().map_err(Error::internal)?),
            None => limits.workspace,
        };
        if let Some(most) = most {
            let used = one(
                self.db,
                "SELECT coalesce(sum(size), 0) FROM _kernel_file WHERE deleted IS NULL AND id <> ?1",
                [id.to_string()],
                |r| r.get::<_, i64>(0),
            )?;
            if used.unwrap_or(0) as u64 + size > most {
                return Err(Error::new("storage_full", "There is no room left for files in this workspace."));
            }
        }
        let sql = "UPDATE _kernel_file SET size = ?2, kind = ?3, link_until = unixepoch() + ?4 WHERE id = ?1";
        self.db.execute(sql, (id.to_string(), size as i64, kind, UPLOAD_SECONDS as i64)).map_err(Error::internal)?;
        Ok(())
    }

    /// Always checked, also for the server's own work: a file has one row.
    pub(crate) fn check_files(&self, t: &TableInfo, id: &[crate::Value]) -> Result<()> {
        let Some(files) = t.files_sql() else { return Ok(()) };
        let ids: Vec<_> = t.id_columns().map(|c| format!("r.{c} = ?")).collect();
        let sql = format!("SELECT 1 FROM {} r WHERE {} AND {files}", t.full_name(), ids.join(" AND "));
        match one(self.db, &sql, params_from_iter(id.iter().map(to_sql)), |_| Ok(()))? {
            Some(()) => Ok(()),
            None => Err(Error::new("file.not_yours", "This file belongs to something else.")),
        }
    }
}
