use futures_util::future::{BoxFuture, ready};
use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex, MutexGuard},
};
use twodb_kernel::Storage;
use twodb_sdk::{Error, Result, UploadLink};

/// Files in memory instead of S3. The links look like `memory:<key>`; use them with
/// [`upload`](Self::upload) and [`download`](Self::download).
#[derive(Clone, Default)]
pub struct MemoryFiles(Arc<Mutex<BTreeMap<String, Vec<u8>>>>);

impl MemoryFiles {
    fn all(&self) -> MutexGuard<'_, BTreeMap<String, Vec<u8>>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
    /// The keys of all files.
    pub fn keys(&self) -> Vec<String> {
        self.all().keys().cloned().collect()
    }

    /// As an app does it. Fails like S3 for another size or a second upload.
    pub fn upload(&self, link: &UploadLink, bytes: impl Into<Vec<u8>>) -> Result<()> {
        let (key, bytes) = (link.url.strip_prefix("memory:").expect("a link of this storage"), bytes.into());
        let size = link.headers.iter().find(|h| h.0 == "content-length").map(|h| h.1.clone());
        let mut all = self.all();
        if size != Some(bytes.len().to_string()) || all.contains_key(key) {
            return Err(Error::new("upload_refused", "The storage refused this."));
        }
        all.insert(key.into(), bytes);
        Ok(())
    }
    pub fn download(&self, link: &str) -> Vec<u8> {
        let key = link.strip_prefix("memory:").expect("a link of this storage").split('?').next().expect("a key");
        self.all().get(key).cloned().expect("the file exists")
    }
}

impl Storage for MemoryFiles {
    fn upload_link(&self, key: &str, size: u64, _: u64) -> Result<UploadLink> {
        Ok(UploadLink { url: format!("memory:{key}"), headers: vec![("content-length".into(), size.to_string())] })
    }
    fn download_link(&self, key: &str, name: &str, kind: &str, _: u64) -> Result<String> {
        Ok(format!("memory:{key}?{name}&{kind}"))
    }
    fn size<'a>(&'a self, key: &'a str) -> BoxFuture<'a, Result<Option<u64>>> {
        Box::pin(ready(Ok(self.all().get(key).map(|b| b.len() as u64))))
    }
    fn put<'a>(&'a self, key: &'a str, bytes: Vec<u8>) -> BoxFuture<'a, Result<()>> {
        self.all().insert(key.into(), bytes);
        Box::pin(ready(Ok(())))
    }
    fn get<'a>(&'a self, key: &'a str) -> BoxFuture<'a, Result<Vec<u8>>> {
        Box::pin(ready(self.all().get(key).cloned().ok_or_else(|| Error::internal("no such file"))))
    }
    fn delete<'a>(&'a self, key: &'a str) -> BoxFuture<'a, Result<()>> {
        self.all().remove(key);
        Box::pin(ready(Ok(())))
    }
    fn list<'a>(&'a self, prefix: &'a str) -> BoxFuture<'a, Result<Vec<String>>> {
        Box::pin(ready(Ok(self.all().keys().filter(|k| k.starts_with(prefix)).take(2).cloned().collect())))
    }
}
