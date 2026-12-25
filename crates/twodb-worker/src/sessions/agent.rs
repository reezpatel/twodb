//! One running agent: its program, and the connection over its input and output.
use super::{hear::Msg, say, testing::patience, view::lock};
use agent_client_protocol::schema::ProtocolVersion;
use agent_client_protocol::v1::ConnectionTo;
use agent_client_protocol::v1::schema::*;
use agent_client_protocol::{
    Agent, ByteStreams, Client, Error, JsonRpcRequest, UntypedMessage, is_connection_terminated, is_incoming_transport_closed, on_receive_notification, on_receive_request,
};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, VecDeque},
    ffi::OsString,
    fs::File,
    io::Write,
    path::PathBuf,
    process::Stdio,
    sync::{Arc, Mutex, atomic::{AtomicBool, AtomicU64, Ordering::SeqCst}},
    time::Duration,
};
use tokio::{io::{AsyncBufReadExt, BufReader}, sync::{mpsc, oneshot}, time::timeout};
use tokio_util::{compat::{TokioAsyncReadCompatExt, TokioAsyncWriteCompatExt}, sync::CancellationToken};

const START: Duration = Duration::from_secs(60);
/// For ending in order, after its input was closed.
const END: Duration = Duration::from_secs(7);

pub struct Program {
    pub agent: String,
    pub command: PathBuf,
    pub args: Vec<OsString>,
    pub env: HashMap<String, String>,
    pub hide: Vec<String>,
    /// Goes through a pipe. Its number is put behind `--settings-fd`.
    pub settings: Option<String>,
}
pub struct Link {
    pub no: u64,
    pub agent: String,
    pub cx: ConnectionTo<Agent>,
    pub init: InitializeResponse,
    /// Everything that comes from it, in its order. Other tasks can put something between.
    pub to: mpsc::Sender<Msg>,
    /// To be replaced by one with the new settings.
    pub old: AtomicBool,
    end: CancellationToken,
    /// The program is gone.
    pub over: CancellationToken,
    /// Everything that it said is saved.
    pub heard: CancellationToken,
}

/// The names that no agent gets from our environment.
pub fn is_hidden(name: &str, hide: &[String]) -> bool {
    name.starts_with("TWODB_") || hide.iter().any(|h| h == name)
}

impl Link {
    /// An error is a text for the user.
    pub async fn start(p: Program) -> Result<(Arc<Link>, mpsc::Receiver<Msg>), String> {
        static COUNT: AtomicU64 = AtomicU64::new(1);
        let shown = p.command.display().to_string();
        let mut c = tokio::process::Command::new(&p.command);
        c.args(&p.args).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
        for (name, _) in std::env::vars_os() {
            if name.to_str().is_some_and(|n| is_hidden(n, &p.hide)) {
                c.env_remove(&name);
            }
        }
        c.envs(&p.env);
        if let Some(home) = std::env::home_dir().filter(|h| h.is_dir()) {
            c.current_dir(home);
        }
        let pipe = p.settings.map(|s| pass(&mut c, s)).transpose().map_err(|e| format!("The settings cannot be passed on: {e}."))?;
        let mut child = c.spawn().map_err(|e| format!("`{shown}` cannot be started: {e}."))?;
        // The program has its own copy of the pipe now.
        drop(c);
        if let Some((mut to, text)) = pipe {
            tokio::task::spawn_blocking(move || drop(to.write_all(text.as_bytes())));
        }
        let (Some(input), Some(output), Some(errors)) = (child.stdin.take(), child.stdout.take(), child.stderr.take()) else {
            return Err(format!("`{shown}` has no input or output."));
        };
        let said = Arc::<Mutex<VecDeque<String>>>::default();
        let listening = tokio::spawn(listen(p.agent.clone(), errors, said.clone()));

        let (to, from) = mpsc::channel(256);
        let (end, over) = (CancellationToken::new(), CancellationToken::new());
        let (tell, told) = oneshot::channel();
        let run = connect(to.clone(), ByteStreams::new(input.compat_write(), output.compat()), tell, end.clone());
        let (agent, last, gone, all) = (p.agent.clone(), to.clone(), over.clone(), said.clone());
        tokio::spawn(async move {
            if let Err(e) = run.await {
                tracing::debug!(agent, "The connection ended: {}", e.message);
            }
            let status = match timeout(END, child.wait()).await {
                Ok(s) => s.ok(),
                Err(_) => {
                    let _ = child.kill().await;
                    None
                }
            };
            let _ = timeout(Duration::from_millis(500), listening).await;
            let mut why = match status {
                Some(s) if !s.success() => format!("The agent ended with {s}."),
                _ => "The agent ended.".to_owned(),
            };
            if let Some(l) = lock(&all).back() {
                why.push_str(&format!(" It said: {l}"));
            }
            gone.cancel();
            let _ = last.send(Msg::Gone { why }).await;
        });
        let failed = |why: String| {
            end.cancel();
            let more = lock(&said).back().map(|l| format!(" It said: {l}")).unwrap_or_default();
            Err(format!("The agent does not work: {why}{more}"))
        };
        let Ok(cx) = told.await else { return failed("it cannot be reached.".into()) };
        let asked = cx.send_request(InitializeRequest::new(ProtocolVersion::V1).client_capabilities(can()).client_info(Implementation::new("twodb-worker", env!("CARGO_PKG_VERSION"))));
        let init = match timeout(patience(START), asked.block_task()).await {
            Ok(Ok(i)) if i.protocol_version == ProtocolVersion::V1 => i,
            Ok(Ok(_)) => return failed("it speaks another version of ACP.".into()),
            Ok(Err(e)) if lost(&e) => {
                // What it said last comes a moment later.
                let _ = timeout(Duration::from_secs(2), over.cancelled()).await;
                return failed("it ended right after its start.".into());
            }
            Ok(Err(e)) => return failed(say::error(&e)),
            Err(_) => return failed("it did not answer.".into()),
        };
        let link = Link { no: COUNT.fetch_add(1, SeqCst), agent: p.agent, cx, init, to, old: AtomicBool::new(false), end, over, heard: CancellationToken::new() };
        Ok((Arc::new(link), from))
    }
    /// Closes its input, so that it ends in order. After a few seconds with force.
    pub fn close(&self) {
        self.end.cancel();
    }
    pub fn works(&self) -> bool {
        !self.end.is_cancelled() && !self.over.is_cancelled() && !self.cx.is_incoming_closed()
    }
    pub async fn ask<R: JsonRpcRequest>(&self, r: R, within: Duration) -> Result<R::Response, Error>
    where
        R::Response: Send,
    {
        let answer = self.cx.send_request(r).block_task();
        match timeout(patience(within), answer).await {
            Ok(r) => r,
            Err(_) => Err(Error::new(-32603, "The agent did not answer.")),
        }
    }
    /// One of our own methods.
    pub async fn own(&self, method: &str, params: Value, within: Duration) -> Result<Value, Error> {
        self.ask(UntypedMessage::new(method, params)?, within).await
    }
    pub fn note(&self, method: &str, params: Value) {
        if let Ok(m) = UntypedMessage::new(method, params) {
            let _ = self.cx.send_notification(m);
        }
    }
    /// It knows this method of ours, e.g. `poke`.
    pub fn knows(&self, what: &str) -> bool {
        say::mark(&self.init.agent_capabilities.meta, what).is_some()
    }
}
/// The connection is gone, so this is no answer of the agent.
pub fn lost(e: &Error) -> bool {
    is_connection_terminated(e) || is_incoming_transport_closed(e)
}

fn can() -> ClientCapabilities {
    let session = ClientSessionCapabilities::new()
        .compaction(CompactionCapabilities::new())
        .notices(NoticeCapabilities::new())
        .config_options(SessionConfigOptionsCapabilities::new().boolean(BooleanConfigOptionCapabilities::new()));
    let ask = ElicitationCapabilities::new().form(ElicitationFormCapabilities::new()).url(ElicitationUrlCapabilities::new());
    let ours = Meta::from_iter([("io.twodb/saved".to_owned(), json!(true))]);
    ClientCapabilities::new().session(session).subagents(SubagentCapabilities::new()).elicitation(ask).meta(ours)
}
/// The program finds the text behind this number. Nothing else can read it.
fn pass(c: &mut tokio::process::Command, text: String) -> std::io::Result<(File, String)> {
    use std::os::fd::AsRawFd;
    // No program that starts at the same time gets it.
    let (from, to) = std::io::pipe()?;
    c.arg("--settings-fd").arg(from.as_raw_fd().to_string());
    let open = move || rustix::io::fcntl_setfd(&from, rustix::io::FdFlags::empty()).map_err(Into::into);
    // SAFETY: one system call, nothing is allocated. Only this program inherits the pipe.
    unsafe { c.pre_exec(open) };
    Ok((File::from(std::os::fd::OwnedFd::from(to)), text))
}
/// Its last words are shown if it fails.
async fn listen(agent: String, errors: tokio::process::ChildStderr, said: Arc<Mutex<VecDeque<String>>>) {
    let mut r = BufReader::new(errors);
    let mut line = vec![];
    while matches!(r.read_until(b'\n', &mut line).await, Ok(n) if n > 0) {
        let text: String = String::from_utf8_lossy(&line).trim().chars().take(300).collect();
        line.clear();
        if !text.is_empty() {
            tracing::debug!(agent, "{text}");
            let mut all = lock(&said);
            all.push_back(text);
            if all.len() > 5 {
                all.pop_front();
            }
        }
    }
}

async fn connect(
    to: mpsc::Sender<Msg>, transport: impl agent_client_protocol::ConnectTo<Client> + 'static, tell: oneshot::Sender<ConnectionTo<Agent>>, end: CancellationToken,
) -> Result<(), Error> {
    let (notes, permissions, questions) = (to.clone(), to.clone(), to);
    Client
        .v1()
        .name("twodb-worker")
        .on_receive_request(async move |r: RequestPermissionRequest, to, _: ConnectionTo<Agent>| {
            let _ = permissions.send(Msg::Permission(r, to)).await;
            Ok(())
        }, on_receive_request!())
        .on_receive_request(async move |r: CreateElicitationRequest, to, _: ConnectionTo<Agent>| {
            let _ = questions.send(Msg::Question(Box::new(r), to)).await;
            Ok(())
        }, on_receive_request!())
        .on_receive_notification(async move |n: UntypedMessage, _: ConnectionTo<Agent>| {
            let msg = match n.method.as_str() {
                "session/update" => match serde_json::from_value::<SessionNotification>(n.params) {
                    Ok(n) => Msg::Update(Box::new(n)),
                    // From a newer version of the protocol.
                    Err(e) => {
                        tracing::debug!("An update is not known: {e}");
                        return Ok(());
                    }
                },
                m if m.starts_with("_io.twodb/") => Msg::Own { method: n.method, params: n.params },
                _ => return Ok(()),
            };
            let _ = notes.send(msg).await;
            Ok(())
        }, on_receive_notification!())
        .connect_with(transport, async move |cx: ConnectionTo<Agent>| {
            let _ = tell.send(cx.clone());
            tokio::select! {
                _ = end.cancelled() => {}
                _ = cx.incoming_closed() => {}
            }
            Ok(())
        })
        .await
}
