use crate::*;
use twodb_contract::prelude::*;

/// Starts code-server if it does not run yet. It is then at `/editor/` of this worker, for whoever shows this key with
/// `Authorization: Bearer`. The key counts until the worker ends, and as long as the app that asked may be here.
#[method("worker.editor.open", public)]
pub struct OpenEditor {
    pub folder: String,
}
impl Returns for OpenEditor {
    type Output = EditorInfo;
    type Error = WorkerError;
}
#[data]
pub struct EditorInfo {
    pub key: String,
    /// What comes after the address: `?folder=..`.
    pub query: String,
}
