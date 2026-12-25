//! What sessions need from the other parts.
use super::{runs::Runs, together::Together};
use crate::{folder::Folders, sessions::Around};
use agent_core::Checked;
use agent_tools::{ToolSettings, Tools};
use async_trait::async_trait;
use serde_json::Value;
use std::{path::PathBuf, sync::Arc};
use tokio_util::sync::CancellationToken;
use worker_api::{AddCheckpoint, ReadFile, WorkerError};

pub(super) struct Parts {
    pub runs: Runs,
    pub folders: Folders,
    pub outputs: PathBuf,
    pub hide: Vec<String>,
    pub together: Arc<Together>,
}

#[async_trait]
impl Around for Parts {
    /// Sessions ask only if commands are allowed.
    async fn command(&self, session: &str, folder: &str, command: &str, cancel: CancellationToken) -> Option<Checked> {
        let settings = ToolSettings { remove_env: self.hide.clone(), ..ToolSettings::new(folder, &self.outputs) };
        let tools = Tools::new(settings).inspect_err(|e| tracing::warn!("A condition cannot be looked at: {e}")).ok()?;
        tools.conditions()?.command(session, command, cancel).await
    }
    async fn job(&self, session: &str, job: &str, cancel: CancellationToken) -> Option<Checked> {
        self.runs.wait(session, job, cancel).await
    }
    async fn lines(&self, folder: &str, path: &str, (first, last): (u32, u32)) -> Result<String, WorkerError> {
        let file = self.folders.read(ReadFile { folder: folder.into(), path: path.into() }).await?;
        let wrong = |why: &str| WorkerError::PathWrong { path: path.into(), why: why.into() };
        let text = file.text.ok_or_else(|| wrong("It is not text."))?;
        pick(&text, file.cut, first, last).map_err(wrong)
    }
    async fn diff(&self, folder: &str) -> Result<String, WorkerError> {
        self.folders.diff(folder).await
    }
    async fn upload(&self, id: &str) -> Result<PathBuf, WorkerError> {
        Ok(self.folders.use_upload(id).await?.path)
    }
    async fn before_message(&self, session: &str, folder: &str) {
        match self.folders.add_checkpoint(AddCheckpoint { folder: folder.into(), about: "Before a message".into() }, Some(session.into())).await {
            Ok(_) | Err(WorkerError::NoRepository) => {}
            Err(e) => tracing::warn!(folder, "There is no checkpoint before this message: {e:?}"),
        }
    }
    async fn files_used(&self, session: &str, _: &str, files: &[String]) {
        files.iter().for_each(|f| self.folders.used(session, f));
    }
    async fn session_over(&self, session: &str, deleted: bool) {
        self.runs.end_session(session, deleted).await;
    }
    async fn mcp_servers(&self, agent: &str, session: &str, _: &str) -> Vec<Value> {
        self.together.mcp_servers(agent, session)
    }
}

/// Lines are counted from 1. `cut`: the end of the file is not there.
fn pick(text: &str, cut: bool, first: u32, last: u32) -> Result<String, &'static str> {
    let (first, last) = (first.max(1) as usize, last as usize);
    if last < first {
        return Err("The last line comes before the first one.");
    }
    let lines: Vec<_> = text.lines().collect();
    if cut && last >= lines.len() {
        return Err("These lines are too far at the end of a very long file.");
    }
    if first > lines.len() {
        return Err("The file is shorter now. These lines are gone.");
    }
    Ok(lines[first - 1..last.min(lines.len())].join("\n"))
}

#[cfg(test)]
#[test]
fn picks_lines() {
    let t = "one\ntwo\r\nthree\n";
    assert_eq!(pick(t, false, 1, 1).unwrap(), "one");
    assert_eq!(pick(t, false, 2, 3).unwrap(), "two\nthree");
    assert_eq!(pick(t, false, 3, 99).unwrap(), "three");
    assert_eq!(pick(t, false, 0, 1).unwrap(), "one");
    assert!(pick(t, false, 4, 4).is_err() && pick(t, false, 3, 2).is_err());
    // The last line may be only a part of one.
    assert!(pick(t, true, 3, 3).is_err() && pick(t, true, 2, 2).is_ok());
}
