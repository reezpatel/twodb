use crate::*;
use twodb_contract::prelude::*;

/// Before [`OpenEditor`]: whether the editor is on this machine. If not, the worker begins to get it. Ask again until it is ready.
#[method("worker.editor.prepare", public)]
pub struct PrepareEditor {}
impl Returns for PrepareEditor {
    type Output = EditorReady;
    type Error = WorkerError;
}
#[data]
pub struct EditorReady {
    pub ready: bool,
    /// How many bytes are here, and how many there are. If these are the same, it is being unpacked.
    pub got: u64,
    pub size: u64,
}

/// Starts code-server if it does not run yet, and waits for it if it has to be installed. It is then at `/editor/` of this worker, for whoever shows this key with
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
