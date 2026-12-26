//! Large immutable objects owned by a plugin rather than one table row.
use crate::{
    Error, Result, UploadLink, WorkspaceId,
    runtime::{Context, Storage, StoredStream},
};
use sha2::Digest;
use std::sync::Arc;

/// A private bucket view. Keys are always below `<workspace>/<plugin>/`.
pub struct Bucket {
    context: Context,
    plugin: &'static str,
}
impl Bucket {
    pub(crate) fn new(context: Context, plugin: &'static str) -> Self {
        Self { context, plugin }
    }
    fn storage(&self) -> Result<Arc<dyn Storage>> {
        self.context.host.storage().ok_or_else(|| Error::new("file.no_storage", "This server has no object storage."))
    }
    fn key(&self, name: &str) -> Result<String> {
        if name.is_empty()
            || name.starts_with('/')
            || name.split('/').any(|p| p.is_empty() || p == "." || p == ".." || p.contains('\0') || p.contains('\\'))
        {
            return Err(Error::new("bucket.invalid_key", "The object key is not a safe relative path."));
        }
        Ok(format!("{}/{}/{}", self.context.scope.workspace, self.plugin, name))
    }
    pub fn workspace(&self) -> WorkspaceId {
        self.context.scope.workspace
    }
    /// Exact-size create-only direct upload, valid for 15 minutes.
    pub async fn upload_link(&self, name: &str, size: u64) -> Result<UploadLink> {
        let key = self.key(name)?;
        self.storage()?.upload_link(&key, size, 15 * 60)
    }
    pub async fn size(&self, name: &str) -> Result<Option<u64>> {
        let key = self.key(name)?;
        self.storage()?.size(&key).await
    }
    pub async fn put(&self, name: &str, bytes: Vec<u8>) -> Result<()> {
        let key = self.key(name)?;
        let size = bytes.len() as u64;
        match self.storage()?.put_stream(&key, size, Box::pin(futures_util::stream::once(async move { Ok(bytes.into()) }))).await {
            Ok(()) => Ok(()),
            Err(e) if e.code == "upload_refused" || e.code == "already_exists" => match self.size(name).await? {
                Some(actual) if actual == size => Ok(()),
                _ => Err(e),
            },
            Err(e) => Err(e),
        }
    }
    /// Streams identity bytes while calculating SHA-256, without buffering a large upload.
    pub async fn hash(&self, name: &str) -> Result<Option<(String, u64)>> {
        use futures_util::StreamExt;

        let Some(mut stream) = self.stream_if_present(name, None).await? else { return Ok(None) };
        let mut hash = sha2::Sha256::new();
        let mut size = 0u64;
        while let Some(piece) = stream.next().await {
            let piece = piece?;
            size = size.checked_add(piece.len() as u64).ok_or_else(|| Error::internal("object length overflow"))?;
            hash.update(&piece);
        }
        Ok(Some((hex::encode(hash.finalize()), size)))
    }
    async fn stream_if_present(&self, name: &str, range: Option<(u64, Option<u64>)>) -> Result<Option<StoredStream>> {
        let key = self.key(name)?;
        if self.storage()?.size(&key).await?.is_none() {
            return Ok(None);
        }
        Ok(Some(self.storage()?.stream(&key, range).await?))
    }
    pub async fn get(&self, name: &str) -> Result<Vec<u8>> {
        let key = self.key(name)?;
        self.storage()?.get(&key).await
    }
    pub async fn stream(&self, name: &str, range: Option<(u64, Option<u64>)>) -> Result<StoredStream> {
        let key = self.key(name)?;
        self.storage()?.stream(&key, range).await
    }
    pub async fn delete(&self, name: &str) -> Result<()> {
        let key = self.key(name)?;
        self.storage()?.delete(&key).await
    }
    pub async fn list(&self, prefix: &str) -> Result<Vec<String>> {
        let key = self.key(prefix)?;
        let base = format!("{}/{}/", self.context.scope.workspace, self.plugin);
        Ok(self.storage()?.list(&key).await?.into_iter().filter_map(|k| k.strip_prefix(&base).map(str::to_owned)).collect())
    }
}
