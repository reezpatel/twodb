//! The methods of ACP 1, for one connection.
use crate::acp::{Acp, Has, Inner, error, model_of, wrong};
use crate::line::{Line, Reply};
use crate::tell::{self, Can, meta};
use crate::{McpHow, McpServer, More, Opening, commands};
use agent_client_protocol::schema::ProtocolVersion;
use agent_client_protocol::v1::schema::*;
use agent_client_protocol::v1::{ConnectionTo, Responder};
use agent_client_protocol::{Agent, Client, Error, JsonRpcNotification, JsonRpcRequest, JsonRpcResponse, Lines, on_receive_notification, on_receive_request};
use agent_core::End;
use futures_util::{sink, stream};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::future::Future;
use std::path::PathBuf;
use std::sync::{Arc, atomic::Ordering::SeqCst};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio_util::sync::CancellationToken;

/// How long a client that sends nothing more may take to read the rest.
const REST: Duration = Duration::from_secs(1);
const PAGE: usize = 50;

#[derive(Debug, Clone, Serialize, Deserialize, JsonRpcRequest)]
#[request(method = "_io.twodb/poke", response = Value)]
#[serde(rename_all = "camelCase")]
pub struct PokeRequest {
    pub session_id: String,
    /// `add`, `list`, `cancel`, `now` or `pause`.
    pub action: String,
    pub id: Option<String>,
    pub prompt: Option<String>,
    pub when: Option<Value>,
    pub times: Option<u32>,
    pub paused: Option<bool>,
    /// For `cron`, if it is not the usual one.
    pub zone: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize, JsonRpcRequest)]
#[request(method = "_io.twodb/wake", response = Value)]
#[serde(rename_all = "camelCase")]
struct WakeRequest {
    session_id: String,
}
/// One of both. With a model, no session has to be open.
#[derive(Debug, Clone, Serialize, Deserialize, JsonRpcRequest)]
#[request(method = "_io.twodb/quota", response = Value)]
#[serde(rename_all = "camelCase")]
struct QuotaRequest {
    session_id: Option<String>,
    model: Option<String>,
}
/// Whether messages of the user wait on the side of the client. They come before pokes.
#[derive(Debug, Clone, Serialize, Deserialize, JsonRpcNotification)]
#[notification(method = "_io.twodb/queue")]
#[serde(rename_all = "camelCase")]
struct QueueNotification {
    session_id: String,
    waiting: bool,
}

/// Answers when everything before it is told.
fn answer<T: JsonRpcResponse>(line: &Arc<Line>, to: Responder<T>, f: impl Future<Output = Result<T, Error>> + Send + 'static) {
    let line = line.clone();
    // Not a task of the connection: what was begun is brought to its end, also if the client goes away.
    tokio::spawn(async move {
        let r = f.await;
        line.after(move |_| drop(to.respond_with_result(r)));
    });
}
/// Opens a session and shows it. `f` makes the reply.
fn enter<T: JsonRpcResponse>(
    a: &Arc<Inner>, line: &Arc<Line>, to: Responder<T>, opening: Result<(Option<String>, Place), Error>, has: Has,
    f: impl FnOnce(&str, Vec<SessionConfigOption>, Option<Value>) -> T + Send + 'static,
) {
    let (a, line) = (a.clone(), line.clone());
    tokio::spawn(async move {
        let opened = async {
            let (id, (folder, mcp, more)) = opening?;
            let o = match id {
                None => a.create(&line, folder, mcp, more).await?,
                Some(session) => a.open(&line, Opening { session, folder, mcp, more }).await?,
            };
            if let Err(e) = a.show(&line, &o, &has).await {
                a.release(o.agent.id()).await;
                return Err(e);
            }
            let options = a.options(&o).await;
            let now = if line.can().saved { Some(a.turn_now(&o).await?) } else { None };
            Ok((o, options, now))
        };
        match opened.await {
            Err(e) => line.after(move |_| drop(to.respond_with_error(e))),
            Ok((o, options, now)) => {
                let r = f(o.agent.id(), options, now.clone());
                line.after(move |_| drop(to.respond(r)));
                a.greet(&line, &o, now).await;
                if line.gone.is_cancelled() {
                    line.leave(o.agent.id());
                    a.release(o.agent.id()).await;
                }
            }
        }
    });
}

impl Acp {
    /// Serves one client, and returns when it is gone. `input` and `output` are from the side of this program. Several clients at the same
    /// time are fine, also with the same session.
    pub async fn serve(
        &self, input: impl AsyncRead + Send + 'static, output: impl AsyncWrite + Send + 'static,
    ) -> agent_core::Result<()> {
        let a = self.0.clone();
        let tag = agent_core::new_id(&*a.clock);
        static LINES: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let line = Line::new(LINES.fetch_add(1, SeqCst), tag, a.store.clone(), a.sizes.clone());
        crate::line::lock(&a.lines).push(line.clone());
        // Also if this future is dropped.
        let left = Left(Some((a.clone(), line.clone())));
        let over = CancellationToken::new();
        // The client does not read any more. That is one way of going.
        let broken = CancellationToken::new();
        let out = {
            let (line, broken) = (line.clone(), broken.clone());
            sink::unfold(Box::pin(output), move |mut out, mut text: String| {
                let (line, broken) = (line.clone(), broken.clone());
                async move {
                    let update = text.contains(r#""method":"session/update""#);
                    text.push('\n');
                    let written = async {
                        out.write_all(text.as_bytes()).await?;
                        out.flush().await
                    };
                    written.await.inspect_err(|_| broken.cancel())?;
                    if update {
                        line.written();
                    }
                    Ok::<_, std::io::Error>(out)
                }
            })
        };
        let state = (BufReader::new(Box::pin(input)), over.clone().drop_guard());
        let lines = stream::unfold(state, |(mut r, over)| async move {
            let mut line = vec![];
            match r.read_until(b'\n', &mut line).await {
                Ok(0) => None,
                Ok(_) => {
                    let text = String::from_utf8_lossy(&line).trim_end_matches(['\n', '\r']).to_owned();
                    Some((Ok(text), (r, over)))
                }
                Err(e) => {
                    tracing::debug!("The input of a client ended: {e}");
                    None
                }
            }
        });
        let served = connect(a.clone(), line.clone(), Lines::new(Box::pin(out), Box::pin(lines)));
        let end = tokio::select! {
            r = served => r,
            _ = async { over.cancelled().await; tokio::time::sleep(REST).await } => Ok(()),
        };
        left.now().await;
        end.or_else(|e| if broken.is_cancelled() { Ok(()) } else { Err(e) }).map_err(|e| agent_core::Error::new("acp.connection", e.message))
    }
}
struct Left(Option<(Arc<Inner>, Arc<Line>)>);
impl Left {
    async fn now(mut self) {
        if let Some((a, line)) = self.0.take() {
            a.left(&line).await;
        }
    }
}
impl Drop for Left {
    fn drop(&mut self) {
        if let (Some((a, line)), Ok(rt)) = (self.0.take(), tokio::runtime::Handle::try_current()) {
            rt.spawn(async move { a.left(&line).await });
        }
    }
}

async fn connect(a: Arc<Inner>, line: Arc<Line>, transport: impl agent_client_protocol::ConnectTo<Agent> + 'static) -> Result<(), Error> {
    macro_rules! with {
        (|$a:ident, $line:ident, $r:ident: $t:ty, $to:ident| $body:expr) => {{
            let ($a, $line) = (a.clone(), line.clone());
            async move |$r: $t, $to: Responder<<$t as JsonRpcRequest>::Response>, _cx: ConnectionTo<Client>| {
                $body;
                Ok(())
            }
        }};
    }
    macro_rules! hears {
        (|$a:ident, $line:ident, $r:ident: $t:ty| $body:expr) => {{
            let ($a, $line) = (a.clone(), line.clone());
            async move |$r: $t, _cx: ConnectionTo<Client>| {
                $body;
                Ok(())
            }
        }};
    }
    let begin = {
        let (a, line) = (a.clone(), line.clone());
        async move |r: InitializeRequest, to: Responder<InitializeResponse>, cx: ConnectionTo<Client>| {
            to.respond(initialize(&a))?;
            line.begin(cx, can(&r.client_capabilities));
            Ok(())
        }
    };
    Agent
        .v1()
        .name("agent-acp")
        .on_receive_request(begin, on_receive_request!())
        .on_receive_request(
            with!(|a, line, r: NewSessionRequest, to| {
                let opening = place(&a, r.cwd, r.mcp_servers, &r.meta).map(|p| (None, p));
                enter(&a, &line, to, opening, Has::All, |id, options, _| NewSessionResponse::new(id.to_owned()).config_options(Some(options)))
            }),
            on_receive_request!(),
        )
        .on_receive_request(
            with!(|a, line, r: LoadSessionRequest, to| {
                let opening = place(&a, r.cwd, r.mcp_servers, &r.meta).map(|p| (Some(r.session_id.0.to_string()), p));
                enter(&a, &line, to, opening, Has::Nothing, |_, options, _| LoadSessionResponse::new().config_options(Some(options)))
            }),
            on_receive_request!(),
        )
        .on_receive_request(
            with!(|a, line, r: ResumeSessionRequest, to| {
                let opening = place(&a, r.cwd, r.mcp_servers, &r.meta).map(|p| (Some(r.session_id.0.to_string()), p));
                let has = r.meta.as_ref().and_then(|m| serde_json::from_value(m.get("io.twodb/after")?.clone()).ok()).map_or(Has::All, Has::Upto);
                enter(&a, &line, to, opening, has, |_, options, now| {
                    let r = ResumeSessionResponse::new().config_options(Some(options));
                    if let Some(now) = now { r.meta(meta("turn", now)) } else { r }
                })
            }),
            on_receive_request!(),
        )
        .on_receive_request(
            with!(|a, line, r: ListSessionsRequest, to| {
                let a = a.clone();
                answer(&line, to, async move { list(&a, r).await })
            }),
            on_receive_request!(),
        )
        .on_receive_request(
            with!(|a, line, r: CloseSessionRequest, to| {
                let (a, line) = (a.clone(), line.clone());
                tokio::spawn(async move { a.close(&line, &r.session_id.0, move || drop(to.respond(CloseSessionResponse::new()))).await })
            }),
            on_receive_request!(),
        )
        .on_receive_request(
            with!(|a, line, r: DeleteSessionRequest, to| {
                let a = a.clone();
                answer(&line, to, async move { a.delete(&r.session_id.0).await.map(|_| DeleteSessionResponse::new()) })
            }),
            on_receive_request!(),
        )
        .on_receive_request(
            with!(|a, line, r: SetSessionTitleRequest, to| {
                let a = a.clone();
                answer(&line, to, async move {
                    let title = crate::show::line(&r.title);
                    if title.is_empty() {
                        return Err(wrong("The title is empty."));
                    }
                    a.set_title(&r.session_id.0, &title).await.map(|_| SetSessionTitleResponse::new(title))
                })
            }),
            on_receive_request!(),
        )
        .on_receive_request(
            with!(|a, line, r: SetSessionConfigOptionRequest, to| {
                let (a, l) = (a.clone(), line.clone());
                answer(&line, to, async move {
                    let o = a.of(&l, &r.session_id.0)?;
                    let SessionConfigOptionValue::ValueId { value } = r.value else { return Err(wrong("The value must be one of the list.")) };
                    a.set_option(&l, &o, &r.config_id.0, &value.0).await.map(SetSessionConfigOptionResponse::new)
                })
            }),
            on_receive_request!(),
        )
        .on_receive_request(
            with!(|a, line, r: PromptRequest, to| {
                match a.of(&line, &r.session_id.0) {
                    Err(e) => line.after(move |_| drop(to.respond_with_error(e))),
                    Ok(o) => {
                        // Here, before a cancellation that comes next is looked at.
                        let (stops, cancelled) = (o.stops.load(SeqCst), to.cancellation());
                        let (a, line) = (a.clone(), line.clone());
                        let reply: Reply = Box::new(move |end| drop(to.respond_with_result(ended(end))));
                        tokio::spawn(async move { a.prompt(&line, &o, r.prompt, stops, cancelled, reply).await });
                    }
                }
            }),
            on_receive_request!(),
        )
        .on_receive_notification(
            hears!(|a, line, r: CancelNotification| {
                let (a, id) = (a.clone(), r.session_id.0.to_string());
                if let Ok(o) = a.of(&line, &id) {
                    // At once, for a prompt that is just being saved.
                    o.stops.fetch_add(1, SeqCst);
                    tokio::spawn(async move { a.stop_now(&o).await });
                } else if line.knows(&id)
                    && let Some(child) = a.agents.get(&id)
                {
                    tokio::spawn(async move { drop(child.stop().await) });
                }
            }),
            on_receive_notification!(),
        )
        .on_receive_request(
            with!(|a, line, r: PokeRequest, to| {
                let (a, l) = (a.clone(), line.clone());
                answer(&line, to, async move {
                    let o = a.of(&l, &r.session_id)?;
                    // It has the session open, so it hears of what changes now before the reply.
                    l.ready(&r.session_id);
                    a.poke(&o, r).await
                })
            }),
            on_receive_request!(),
        )
        .on_receive_request(
            with!(|a, line, r: WakeRequest, to| {
                let (a, l) = (a.clone(), line.clone());
                answer(&line, to, async move {
                    let woken = a.of(&l, &r.session_id)?.agent.wake().await.map_err(error)?;
                    Ok(json!({ "woken": woken.is_some() }))
                })
            }),
            on_receive_request!(),
        )
        .on_receive_request(
            with!(|a, line, r: QuotaRequest, to| {
                let (a, l) = (a.clone(), line.clone());
                answer(&line, to, async move {
                    let model = match (r.model, r.session_id) {
                        (Some(m), _) => m,
                        (None, Some(s)) => model_of(&*a.of(&l, &s)?),
                        (None, None) => return Err(wrong("`sessionId` or `model` is missing.")),
                    };
                    let quota = a.host.quota(&model).await.map_err(error)?;
                    Ok(json!({ "model": model, "quota": quota }))
                })
            }),
            on_receive_request!(),
        )
        .on_receive_notification(
            hears!(|a, line, r: QueueNotification| {
                line.set_waiting(&r.session_id, r.waiting);
                if let (false, Ok(o)) = (r.waiting, a.of(&line, &r.session_id)) {
                    o.agent.look_for_pokes();
                }
            }),
            on_receive_notification!(),
        )
        .connect_to(transport)
        .await
}

fn initialize(a: &Inner) -> InitializeResponse {
    let session = SessionCapabilities::new()
        .list(SessionListCapabilities::new())
        .delete(SessionDeleteCapabilities::new())
        .title(SessionTitleCapabilities::new())
        .resume(SessionResumeCapabilities::new())
        .close(SessionCloseCapabilities::new());
    let ours = ["poke", "turn", "wake", "queue", "saved", "quota"].into_iter().flat_map(|k| meta(k, json!({}))).collect::<Meta>();
    let can = AgentCapabilities::new()
        .load_session(true)
        .prompt_capabilities(PromptCapabilities::new().image(true).embedded_context(true))
        .mcp_capabilities(McpCapabilities::new().http(true))
        .session_capabilities(session)
        .meta(ours);
    // The newest one that is known here. A client that does not know it ends the connection.
    InitializeResponse::new(ProtocolVersion::V1).agent_capabilities(can).agent_info(Implementation::new(a.name.0.clone(), a.name.1.clone()))
}
fn can(c: &ClientCapabilities) -> Can {
    let session = c.session.as_ref();
    Can {
        form: c.elicitation.as_ref().is_some_and(|e| e.supports_form()),
        subagents: c.subagents.is_some(),
        notices: session.is_some_and(|s| s.notices.is_some()),
        compaction: session.is_some_and(|s| s.compaction.is_some()),
        saved: c.meta.as_ref().is_some_and(|m| m.get("io.twodb/saved").is_some_and(|v| v == true)),
    }
}
type Place = (Option<PathBuf>, Vec<McpServer>, More);
fn place(a: &Inner, cwd: PathBuf, servers: Vec<agent_client_protocol::v1::schema::McpServer>, meta: &Option<Meta>) -> Result<Place, Error> {
    if a.folders && !cwd.is_absolute() {
        return Err(wrong("`cwd` must be a full path."));
    }
    use agent_client_protocol::v1::schema::McpServer as Theirs;
    let one = |s| match s {
        Theirs::Stdio(s) => {
            let env = s.env.into_iter().map(|e| (e.name, e.value)).collect();
            Ok(McpServer { name: s.name, how: McpHow::Program { command: s.command, args: s.args, env } })
        }
        Theirs::Http(s) => {
            let headers = s.headers.into_iter().map(|h| (h.name, h.value)).collect();
            Ok(McpServer { name: s.name, how: McpHow::Http { url: s.url, headers } })
        }
        _ => Err(wrong("MCP servers can only be programs, or be reached over HTTP.")),
    };
    let more = meta.as_ref().and_then(|m| m.get("io.twodb/session")).cloned().unwrap_or_default();
    Ok((a.folders.then_some(cwd), servers.into_iter().map(one).collect::<Result<_, _>>()?, More(more)))
}
fn ended(end: agent_core::Result<End>) -> Result<PromptResponse, Error> {
    let end = end.map_err(error)?;
    match (tell::reason(&end), end) {
        (Some(r), End::Failed { code, .. }) => Ok(PromptResponse::new(r).meta(meta("failed", json!(code)))),
        (Some(r), _) => Ok(PromptResponse::new(r)),
        (None, End::Failed { code, message }) => Err(Error::new(-32603, message).data(json!({ "code": code }))),
        (None, _) => Ok(PromptResponse::new(StopReason::EndTurn)),
    }
}

/// The one that was used last comes first. Those without a message are left out.
async fn list(a: &Inner, r: ListSessionsRequest) -> Result<ListSessionsResponse, Error> {
    let after = match &r.cursor {
        None => None,
        Some(c) => {
            let read = c.split_once('-').and_then(|(at, id)| Some((at.parse::<i64>().ok()?, id.to_owned())));
            Some(read.ok_or_else(|| wrong("This cursor is not valid."))?)
        }
    };
    let mut found = vec![];
    let mut more = None;
    for (s, at) in a.store.sessions().await.map_err(error)? {
        let Some(at) = at else { continue };
        if after.as_ref().is_some_and(|c| (at, &s.id) >= (c.0, &c.1)) {
            continue;
        }
        let about = crate::about::About::read(&s.about);
        if a.folders && r.cwd.is_some() && r.cwd != about.folder {
            continue;
        }
        if found.len() == PAGE {
            more = found.last().map(|(at, i): &(i64, SessionInfo)| format!("{at}-{}", i.session_id.0));
            break;
        }
        let folder = about.folder.unwrap_or_else(|| "/".into());
        let info = SessionInfo::new(s.id, folder).title(about.title.or(Some(s.title)).filter(|t| !t.is_empty()));
        found.push((at, info.updated_at(Some(commands::time(at)))));
    }
    Ok(ListSessionsResponse::new(found.into_iter().map(|f| f.1).collect()).next_cursor(more))
}
