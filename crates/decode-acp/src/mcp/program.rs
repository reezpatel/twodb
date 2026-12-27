//! MCP servers that are programs. `hold` ends them with everything they started.
use agent_mcp::{Process, Program, Started};
use async_trait::async_trait;
use std::{path::PathBuf, process::Stdio, sync::{Arc, Mutex, PoisonError}, time::Duration};
use tokio::{io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, BufReader}, process::{Child, Command}};
use tokio_util::task::AbortOnDropHandle;

/// For ending by itself.
const END: Duration = Duration::from_secs(3);

pub struct Held {
    pub name: String,
    /// `decode-acp`, for `hold`.
    pub holder: PathBuf,
    pub folder: PathBuf,
    pub command: PathBuf,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    pub secrets: Vec<String>,
}
#[async_trait]
impl Program for Held {
    async fn start(&self) -> Result<Started, String> {
        let mut c = Command::new(&self.holder);
        c.args(["hold", "--"]).arg(&self.command).args(&self.args).envs(self.env.iter().map(|(k, v)| (k, v))).current_dir(&self.folder);
        // Without a kill on drop: `hold` ends by itself, and cleans up.
        let mut child = c.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| format!("it cannot be started: {e}"))?;
        let (Some(out), Some(to), Some(err)) = (child.stdout.take(), child.stdin.take(), child.stderr.take()) else {
            return Err("it has no input or output".into());
        };
        let last = Arc::new(Mutex::new(String::new()));
        let errors = AbortOnDropHandle::new(tokio::spawn(log(self.name.clone(), self.secrets.clone(), err, last.clone())));
        Ok(Started { out: Box::new(out), to: Box::new(to), process: Box::new(Running { child, errors, last }) })
    }
}
struct Running {
    child: Child,
    /// Reads what it writes to its error output.
    errors: AbortOnDropHandle<()>,
    last: Arc<Mutex<String>>,
}
#[async_trait]
impl Process for Running {
    async fn last_words(&mut self) -> String {
        // They may still be on the way.
        let _ = tokio::time::timeout(Duration::from_millis(300), &mut self.errors).await;
        self.last.lock().unwrap_or_else(PoisonError::into_inner).clone()
    }
    async fn end(&mut self) {
        let _ = tokio::time::timeout(END, self.child.wait()).await;
    }
}

/// Into our own log. The last lines are kept, for an error.
async fn log(name: String, secrets: Vec<String>, from: impl AsyncRead + Unpin, last: Arc<Mutex<String>>) {
    let mut lines = BufReader::new(from);
    let mut line = vec![];
    loop {
        line.clear();
        // A line without an end must not fill the memory.
        match (&mut lines).take(16 << 10).read_until(b'\n', &mut line).await {
            Ok(n) if n > 0 => {}
            _ => return,
        }
        let text = agent_mcp::hide(&secrets, String::from_utf8_lossy(&line).trim_end());
        if !text.is_empty() {
            tracing::info!(server = name, "{text}");
            let mut last = last.lock().unwrap_or_else(PoisonError::into_inner);
            let from = last.len().saturating_sub(500);
            let from = (from..=last.len()).find(|i| last.is_char_boundary(*i)).unwrap_or(0);
            *last = format!("{} {text}", &last[from..]).trim().to_owned();
        }
    }
}
