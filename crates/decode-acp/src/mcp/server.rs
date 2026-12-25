//! One server: started when it is needed, and started again if it ended.
use super::{Rules, http, output::output};
use agent_acp::{McpHow, McpServer};
use agent_core::{Output, ToolCx};
use reqwest::header::{HeaderName, HeaderValue};
use rmcp::{
    ClientHandler, RoleClient, ServiceError, ServiceExt,
    model::{CallToolRequest, CallToolRequestParams, CancelledNotification, CancelledNotificationParam, ClientCapabilities, ClientConfig, ClientRequest,
        Implementation, JsonObject, ProgressNotificationParam, ProgressToken, ServerResult, Tool},
    service::{NotificationContext, Peer, PeerRequestOptions, RunningService},
    transport::{StreamableHttpClientTransport, async_rw::AsyncRwTransport, streamable_http_client::StreamableHttpClientTransportConfig},
};
use std::{
    collections::{HashMap, VecDeque},
    process::Stdio,
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, BufReader},
    process::{Child, Command},
    sync::Mutex as Slow,
};
use tokio_util::task::AbortOnDropHandle;

/// A tool may say nothing for so long. News about its progress count.
const SILENCE: Duration = Duration::from_secs(600);
/// To start again in the middle of a session.
const AGAIN: Duration = Duration::from_secs(15);
/// For ending by itself.
const END: Duration = Duration::from_secs(3);
const PAGES: usize = 50;

type Progress = Arc<dyn Fn(String) + Send + Sync>;
type Listeners = Arc<Mutex<Listening>>;
#[derive(Default)]
struct Listening {
    calls: HashMap<ProgressToken, Progress>,
    /// Came before the call was in `calls`: its token is known only once the request is sent, and a server can be faster.
    early: VecDeque<(ProgressToken, String)>,
}
/// Also news of calls that are over come here, so there must be an end.
const EARLY: usize = 50;
impl Listening {
    fn begin(&mut self, token: ProgressToken, show: Progress) {
        let (mine, others) = std::mem::take(&mut self.early).into_iter().partition::<VecDeque<_>, _>(|(t, _)| *t == token);
        self.early = others;
        mine.into_iter().for_each(|(_, text)| show(text));
        self.calls.insert(token, show);
    }
    fn news(&mut self, token: ProgressToken, text: String) {
        match self.calls.get(&token) {
            Some(show) => show(text),
            None => {
                self.early.push_back((token, text));
                self.early.drain(..self.early.len().saturating_sub(EARLY));
            }
        }
    }
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

pub struct Server {
    pub name: String,
    how: McpHow,
    secrets: Secrets,
    rules: Rules,
    now: Slow<Now>,
}
#[derive(Default)]
struct Now {
    live: Option<Arc<Live>>,
    closed: bool,
}
struct Live {
    service: Slow<Option<RunningService<RoleClient, Handler>>>,
    peer: Peer<RoleClient>,
    listeners: Listeners,
    child: Slow<Option<Child>>,
    /// Reads what it writes to its error output.
    _errors: Option<AbortOnDropHandle<()>>,
}

#[derive(Clone, Default)]
struct Handler(Listeners);
impl ClientHandler for Handler {
    fn get_info(&self) -> ClientConfig {
        ClientConfig::new(ClientCapabilities::default(), Implementation::new("decode-acp", env!("CARGO_PKG_VERSION")))
    }
    async fn on_progress(&self, p: ProgressNotificationParam, _: NotificationContext<RoleClient>) {
        let of = p.total.map(|t| format!("/{t}")).unwrap_or_default();
        let text = format!("{}{of} {}\n", p.progress, p.message.unwrap_or_default());
        lock(&self.0).news(p.progress_token, text);
    }
}

impl Server {
    pub fn new(s: McpServer, rules: Rules) -> Self {
        Server { name: s.name, secrets: Secrets::of(&s.how), how: s.how, rules, now: Slow::default() }
    }
    /// Starts it and gives its tools, and what it says about their use.
    pub async fn first(&self, within: Duration) -> Result<(Vec<Tool>, String), String> {
        let get = async {
            let live = self.live().await?;
            // Without tools there is nothing to use.
            if live.peer.peer_info().is_some_and(|i| i.capabilities.tools.is_none()) {
                return Err("it has no tools".into());
            }
            let about = live.peer.peer_info().and_then(|i| i.instructions.clone()).unwrap_or_default().trim().to_owned();
            let tools = live.peer.list_all_tools_with_max_pages(PAGES).await.map_err(|e| format!("it does not tell its tools: {}", self.said(&e)))?;
            Ok((tools.items, about))
        };
        let tools = tokio::time::timeout(within, get).await.unwrap_or_else(|_| Err(format!("it was not ready after {} seconds", within.as_secs())));
        if tools.is_err() {
            self.close().await;
        }
        tools
    }
    pub async fn close(&self) {
        let live = {
            let mut now = self.now.lock().await;
            now.closed = true;
            now.live.take()
        };
        if let Some(live) = live {
            live.end().await;
        }
    }

    pub async fn call(&self, cx: &ToolCx, tool: &str, input: JsonObject) -> Result<Output, String> {
        let live = tokio::select! {
            _ = cx.cancel.cancelled() => return Err("Cancelled. Nothing was run.".into()),
            live = self.live() => live.map_err(|e| format!("The MCP server `{}` does not run: {e}. Nothing was run.", self.name))?,
        };
        let request = ClientRequest::CallToolRequest(CallToolRequest::new(CallToolRequestParams::new(tool.to_owned()).with_arguments(input)));
        let options = PeerRequestOptions::with_timeout(SILENCE).reset_timeout_on_progress();
        let sent = live.peer.send_cancellable_request(request, options).await;
        let handle = sent.map_err(|e| format!("The MCP server `{}` could not be asked: {}.", self.name, self.said(&e)))?;
        let (id, token) = (handle.id.clone(), handle.progress_token.clone());
        lock(&live.listeners).begin(token.clone(), cx.progress.clone());
        let _forget = Forget(live.listeners.clone(), token);
        let done = tokio::select! {
            _ = cx.cancel.cancelled() => {
                let stop = CancelledNotification::new(CancelledNotificationParam::new(Some(id), Some("The user stopped it.".into())));
                let _ = tokio::time::timeout(Duration::from_secs(1), live.peer.send_notification(stop.into())).await;
                return Err("Cancelled. The server was told, but may have done it already.".into());
            }
            done = handle.await_response() => done,
        };
        match done {
            Ok(ServerResult::CallToolResult(r)) => {
                let mut out = output(r);
                out.text = self.rules.tools.shorten(&cx.session, &cx.call, out.text).await;
                Ok(out)
            }
            Ok(_) => Err(format!("The MCP server `{}` gave an answer that is not known here.", self.name)),
            Err(ServiceError::McpError(e)) => Err(self.clean(&e.message)),
            Err(ServiceError::Timeout { .. }) => {
                // It hangs, so the next call gets a new one.
                self.drop_live(&live).await;
                let minutes = SILENCE.as_secs() / 60;
                Err(format!("The MCP server `{}` said nothing for {minutes} minutes and was stopped. It is not known whether it did something.", self.name))
            }
            Err(e) => {
                let gone = live.peer.is_transport_closed() || matches!(e, ServiceError::TransportClosed);
                let gone = if gone { " It is started again at the next call." } else { "" };
                Err(format!("The MCP server `{}` failed: {}. It is not known whether it did something.{gone}", self.name, self.said(&e)))
            }
        }
    }

    /// The running server, or a new one.
    async fn live(&self) -> Result<Arc<Live>, String> {
        let mut now = self.now.lock().await;
        if now.closed {
            return Err("the session was closed".into());
        }
        if let Some(live) = now.live.as_ref().filter(|l| !l.peer.is_transport_closed()) {
            return Ok(live.clone());
        }
        if let Some(old) = now.live.take() {
            old.end().await;
        }
        let new = tokio::time::timeout(AGAIN, self.start()).await.unwrap_or_else(|_| Err(format!("it was not ready after {} seconds", AGAIN.as_secs())));
        let new = Arc::new(new?);
        now.live = Some(new.clone());
        Ok(new)
    }
    async fn drop_live(&self, which: &Arc<Live>) {
        let mut now = self.now.lock().await;
        if now.live.as_ref().is_some_and(|l| Arc::ptr_eq(l, which)) {
            now.live = None;
        }
        drop(now);
        which.end().await;
    }
    async fn start(&self) -> Result<Live, String> {
        let handler = Handler::default();
        let listeners = handler.0.clone();
        let (service, child, errors) = match &self.how {
            McpHow::Program { command, args, env } => {
                let mut c = Command::new(&self.rules.holder);
                c.args(["hold", "--"]).arg(command).args(args).envs(env.iter().map(|(k, v)| (k, v))).current_dir(&self.rules.folder);
                // Without a kill on drop: `hold` ends by itself, and cleans up.
                let mut child = c.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| format!("it cannot be started: {e}"))?;
                let (Some(out), Some(to), Some(err)) = (child.stdout.take(), child.stdin.take(), child.stderr.take()) else {
                    return Err("it has no input or output".into());
                };
                let last = Arc::new(Mutex::new(String::new()));
                let errors = AbortOnDropHandle::new(tokio::spawn(log(self.name.clone(), self.secrets.clone(), err, last.clone())));
                match handler.serve(AsyncRwTransport::new_client(out, to)).await {
                    Ok(s) => (s, Some(child), Some(errors)),
                    Err(e) => {
                        // Its last words may still be on the way.
                        let _ = tokio::time::timeout(Duration::from_millis(300), errors).await;
                        let last = lock(&last).clone();
                        let why = if last.is_empty() { self.clean(&e.to_string()) } else { self.clean(&last) };
                        return Err(format!("it does not speak MCP: {why}"));
                    }
                }
            }
            McpHow::Http { url, headers } => {
                let transport = StreamableHttpClientTransport::with_client(http::client(url, self.rules.may_be_private(url))?, config(url, headers)?);
                let service = handler.serve(transport).await.map_err(|e| format!("it does not answer: {}", self.clean(&innermost(&e))))?;
                (service, None, None)
            }
        };
        Ok(Live { peer: service.peer().clone(), service: Slow::new(Some(service)), listeners, child: Slow::new(child), _errors: errors })
    }
    fn said(&self, e: &ServiceError) -> String {
        self.clean(&innermost(e))
    }
    fn clean(&self, text: &str) -> String {
        let short: String = self.secrets.hide(text).trim().chars().take(1000).collect();
        short.trim_end_matches('.').to_owned()
    }
}
/// What must not be in a text from outside, as those go to the model, the user and the log.
#[derive(Clone)]
struct Secrets(Arc<Vec<String>>);
impl Secrets {
    fn of(how: &McpHow) -> Self {
        let all: Vec<&str> = match how {
            McpHow::Program { env, .. } => env.iter().map(|(_, v)| v.as_str()).collect(),
            // `Bearer abc`: also without the first word.
            McpHow::Http { url, headers } => headers.iter().flat_map(|(_, v)| [v.as_str(), v.rsplit(' ').next().unwrap_or(v)]).chain([url.as_str()]).collect(),
        };
        // Short ones are no keys, and would tear holes into every text.
        Secrets(Arc::new(all.into_iter().filter(|s| s.len() >= 6).map(Into::into).collect()))
    }
    fn hide(&self, text: &str) -> String {
        self.0.iter().fold(text.to_owned(), |t, s| t.replace(s, "[secret]"))
    }
}
/// The one that says what happened.
fn innermost(e: &dyn std::error::Error) -> String {
    let mut e = e;
    while let Some(next) = e.source() {
        e = next;
    }
    e.to_string()
}

struct Forget(Listeners, ProgressToken);
impl Drop for Forget {
    fn drop(&mut self) {
        lock(&self.0).calls.remove(&self.1);
    }
}

impl Live {
    async fn end(&self) {
        if let Some(mut s) = self.service.lock().await.take() {
            // This closes its input.
            let _ = s.close_with_timeout(END).await;
        }
        if let Some(mut child) = self.child.lock().await.take() {
            let _ = tokio::time::timeout(END, child.wait()).await;
        }
    }
}

fn config(url: &str, headers: &[(String, String)]) -> Result<StreamableHttpClientTransportConfig, String> {
    let mut all = HashMap::new();
    for (name, value) in headers {
        let (Ok(n), Ok(mut v)) = (HeaderName::try_from(name), HeaderValue::try_from(value)) else {
            return Err(format!("the header `{name}` is wrong"));
        };
        v.set_sensitive(true);
        all.insert(n, v);
    }
    Ok(StreamableHttpClientTransportConfig::with_uri(url).custom_headers(all))
}

/// Into our own log. The last lines are kept, for an error.
async fn log(name: String, secrets: Secrets, from: impl AsyncRead + Unpin, last: Arc<Mutex<String>>) {
    let mut lines = BufReader::new(from);
    let mut line = vec![];
    loop {
        line.clear();
        // A line without an end must not fill the memory.
        match (&mut lines).take(16 << 10).read_until(b'\n', &mut line).await {
            Ok(n) if n > 0 => {}
            _ => return,
        }
        let text = secrets.hide(String::from_utf8_lossy(&line).trim_end());
        if !text.is_empty() {
            tracing::info!(server = name, "{text}");
            let mut last = lock(&last);
            let from = last.len().saturating_sub(500);
            let from = (from..=last.len()).find(|i| last.is_char_boundary(*i)).unwrap_or(0);
            *last = format!("{} {text}", &last[from..]).trim().to_owned();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rmcp::model::NumberOrString;

    /// A fast server reports before we know the token of the call.
    #[test]
    fn news_that_come_early() {
        let token = |n| ProgressToken(NumberOrString::Number(n));
        let (mut l, seen) = (Listening::default(), Arc::new(Mutex::new(vec![])));
        let to = seen.clone();
        l.news(token(1), "a".into());
        l.news(token(2), "of another call".into());
        l.begin(token(1), Arc::new(move |t| lock(&to).push(t)));
        l.news(token(1), "b".into());
        assert_eq!(*lock(&seen), ["a", "b"]);
        (0..200).for_each(|n| l.news(token(3), n.to_string()));
        assert_eq!((l.early.len(), l.early[0].1.as_str()), (EARLY, "150"));
    }
}
