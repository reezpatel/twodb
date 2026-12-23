//! The connection between plugins and the kernel. Plugins do not use this.
use crate::{Error, MethodInfo, Principal, Scope, TableInfo, UploadLink, WorkspaceId, db::RawTx};
pub use rusqlite::Connection;
use futures_util::future::BoxFuture;
use serde_json::Value;
use std::{any::Any, sync::Arc};

/// A request, reply or error whose type only the two plugins know. Calls between plugins are not
/// turned into JSON.
pub type Boxed = Box<dyn Any + Send>;

pub enum Failure {
    /// The method's own error type.
    Method(Boxed),
    Other(Error),
}

/// Implemented by the kernel.
pub trait Host: Send + Sync {
    fn call(&self, method: &'static str, request: Boxed, context: Context) -> BoxFuture<'static, Result<Boxed, Failure>>;
    /// Runs `work` in one transaction, which is saved if it returns true.
    fn transaction(&self, workspace: WorkspaceId, work: Work) -> BoxFuture<'static, Result<(), Error>>;
    /// The checks for a table, by its full name.
    fn checks(&self, table: &str) -> &[Check];
    fn storage(&self) -> Option<Arc<dyn Storage>>;
    fn file_limits(&self) -> FileLimits;
    /// Encrypts a value of the encrypted key-value store.
    fn seal(&self, workspace: WorkspaceId, plugin: &str, key: &str, plain: &[u8]) -> Result<Vec<u8>, Error>;
    fn unseal(&self, workspace: WorkspaceId, plugin: &str, key: &str, sealed: &[u8]) -> Result<Vec<u8>, Error>;
}

/// In bytes.
#[derive(Debug, Clone, Copy)]
pub struct FileLimits {
    pub one_file: u64,
    /// All files of a workspace together. A workspace can have a limit of its own.
    pub workspace: Option<u64>,
}

/// Where the bytes of files are. Keys look like `<workspace>/<plugin>/<file>`.
pub trait Storage: Send + Sync {
    /// The link works for this size only, and not if there already is a file.
    fn upload_link(&self, key: &str, size: u64, seconds: u64) -> Result<UploadLink, Error>;
    fn download_link(&self, key: &str, name: &str, kind: &str, seconds: u64) -> Result<String, Error>;
    /// None if there is no such file.
    fn size<'a>(&'a self, key: &'a str) -> BoxFuture<'a, Result<Option<u64>, Error>>;
    fn put<'a>(&'a self, key: &'a str, bytes: Vec<u8>) -> BoxFuture<'a, Result<(), Error>>;
    fn get<'a>(&'a self, key: &'a str) -> BoxFuture<'a, Result<Vec<u8>, Error>>;
    /// No error if there is no such file.
    fn delete<'a>(&'a self, key: &'a str) -> BoxFuture<'a, Result<(), Error>>;
    /// Some of the keys that start with `prefix`; empty only if there are none.
    fn list<'a>(&'a self, prefix: &'a str) -> BoxFuture<'a, Result<Vec<String>, Error>>;
}

pub type Work = Box<dyn FnOnce(&Connection) -> bool + Send>;
/// Gets the old and the new values of the row.
pub type Check = Box<dyn Fn(&RawTx, Option<Vec<crate::Value>>, Option<Vec<crate::Value>>) -> Result<(), Error> + Send + Sync>;

/// Everything a plugin registered.
#[derive(Default)]
pub struct Offer {
    pub handlers: Vec<Handler>,
    pub tables: Vec<TableInfo>,
    pub migrations: Vec<&'static str>,
    /// With the full name of the table.
    pub checks: Vec<(String, Check)>,
}

#[derive(Clone)]
pub struct Context {
    pub host: Arc<dyn Host>,
    pub caller: Principal,
    pub scope: Scope,
    /// The method that runs does not look at spaces.
    pub ignore_spaces: bool,
    /// How many calls led to this one.
    pub depth: u32,
}

/// A method with its types hidden, so the kernel can keep all of them in one list.
pub struct Handler {
    pub info: MethodInfo,
    pub run: Box<dyn Fn(Context, Boxed) -> BoxFuture<'static, Result<Boxed, Failure>> + Send + Sync>,
    pub request_from_json: fn(Value) -> Result<Boxed, Error>,
    pub reply_to_json: fn(Boxed) -> Result<Value, Error>,
    pub error: fn(Boxed) -> Error,
}

/// The kernel only connects a request with the handler of the same method, so the types match.
pub fn open<T: 'static>(b: Boxed) -> T {
    *b.downcast().expect("two methods have the same name")
}
