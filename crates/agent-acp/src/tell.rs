//! Turns what happens in a session into updates for one client. Text arrives in pieces while it is written; the saved entries decide
//! what is missing. So the same code tells a running session, one that is loaded, and what a slow client missed.
use crate::show;
use agent_client_protocol::schema::MaybeUndefined;
use agent_client_protocol::v1::schema::{
    CompactionStatus, CompactionUpdate, ContentBlock, ContentChunk, EmbeddedResource, EmbeddedResourceResource, Meta, Notice, NoticeSeverity,
    Plan, PlanEntry, PlanEntryPriority, PlanEntryStatus, SessionMessage, SessionReference, SessionUpdate, StopReason, TextResourceContents,
    ToolCall, ToolCallContent, ToolCallStatus, ToolCallUpdate, ToolCallUpdateFields, UsageUpdate,
};
use agent_core::{Call, End, Entry, Item, Origin, Output, Part, Reply, StepState};
use serde_json::{Value, json};
use std::{collections::HashMap, path::PathBuf};

/// So much of the output of a running tool is shown.
const TAIL: usize = 8_000;
/// If the provider does not say how much fits into a model.
pub const SIZE: u64 = 128_000;

/// What the client understands.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Can {
    pub form: bool,
    pub subagents: bool,
    pub notices: bool,
    pub compaction: bool,
    /// It keeps a log of its own, and wants to know which entry it has completely.
    pub saved: bool,
}

/// An update. Of those with the same key, only the last one counts, except for text, which is joined.
#[derive(Debug, Clone)]
pub struct Tell {
    pub key: Option<Key>,
    pub update: SessionUpdate,
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Key {
    Text(String),
    Progress(String),
    Usage,
    Options,
    Commands,
}
impl From<SessionUpdate> for Tell {
    fn from(update: SessionUpdate) -> Self {
        Tell { key: None, update }
    }
}

pub fn meta(key: &str, value: Value) -> Meta {
    Meta::from_iter([(format!("io.twodb/{key}"), value)])
}
fn chunk(id: &str, text: &str) -> ContentChunk {
    ContentChunk::new(show::text(text)).message_id(Some(id.to_owned().into()))
}
fn piece(id: &str, text: &str, thinking: bool) -> Tell {
    let c = chunk(id, text);
    let update = if thinking { SessionUpdate::AgentThoughtChunk(c) } else { SessionUpdate::AgentMessageChunk(c) };
    Tell { key: Some(Key::Text(id.into())), update }
}
/// A text that is not from the model.
pub fn say(id: &str, text: &str, m: Meta) -> Tell {
    SessionUpdate::AgentMessageChunk(chunk(id, text).meta(m)).into()
}

struct Known {
    name: String,
    /// The client heard of it.
    told: bool,
    runs: bool,
    done: bool,
    output: String,
}

/// The reply that is just being written.
#[derive(Default)]
struct Shown {
    text: usize,
    thinking: usize,
    calls: Vec<String>,
}
impl Shown {
    fn nothing(&self) -> bool {
        self.text == 0 && self.thinking == 0 && self.calls.is_empty()
    }
}

pub struct Teller {
    can: Can,
    pub folder: Option<PathBuf>,
    /// The last entry that was told.
    pub n: u64,
    /// Pieces are shown only if none of the reply was missed.
    pub pieces: bool,
    /// The entry with the message of this client, which shows it already.
    pub own: u64,
    /// This turn is from a prompt of this client, which waits for the reply.
    prompting: bool,
    /// Makes the ids of messages different from those of an earlier connection.
    tag: String,
    tries: u32,
    shown: Shown,
    calls: HashMap<String, Known>,
    order: Vec<String>,
    compacting: Option<String>,
    parent: Option<String>,
}

impl Teller {
    pub fn new(can: Can, folder: Option<PathBuf>, parent: Option<String>, n: u64, tag: String) -> Self {
        Teller {
            can, folder, n, tag, parent, pieces: true, own: 0, prompting: false, tries: 0, shown: Shown::default(), calls: HashMap::new(),
            order: vec![], compacting: None,
        }
    }
    fn id(&self, letter: char, n: u64) -> String {
        let tries = if self.tries > 0 { format!(".{}", self.tries) } else { String::new() };
        format!("{letter}{n}{}{tries}", self.tag)
    }

    pub fn piece(&mut self, text: &str, thinking: bool) -> Option<Tell> {
        if !self.pieces || text.is_empty() {
            return None;
        }
        let count = if thinking { &mut self.shown.thinking } else { &mut self.shown.text };
        *count += text.len();
        let id = self.id(if thinking { 't' } else { 'r' }, self.n + 1);
        Some(piece(&id, text, thinking))
    }
    pub fn calling(&mut self, call: String, name: String) -> Option<Tell> {
        if !self.pieces || hidden(&name) {
            return None;
        }
        let new = ToolCall::new(call.clone(), show::title(&name, &Value::Null)).name(name.clone()).kind(show::kind(&name));
        self.shown.calls.push(call.clone());
        self.calls.insert(call, Known { name, told: true, runs: false, done: false, output: String::new() });
        Some(SessionUpdate::ToolCall(new).into())
    }
    pub fn progress(&mut self, call: &str, text: &str) -> Option<Tell> {
        let c = self.calls.get_mut(call).filter(|c| c.told && !c.done)?;
        c.runs = true;
        c.output.push_str(text);
        if c.output.len() > 2 * TAIL {
            let at = (c.output.len() - TAIL..).find(|i| c.output.is_char_boundary(*i))?;
            // From the start of a line, if there is one.
            let at = c.output[at..].find('\n').map_or(at, |i| at + i + 1);
            c.output.drain(..at);
        }
        let fields = ToolCallUpdateFields::new().status(ToolCallStatus::InProgress).content(show::output_text(&c.name, &c.output));
        let update = SessionUpdate::ToolCallUpdate(ToolCallUpdate::new(call.to_owned(), fields));
        Some(Tell { key: Some(Key::Progress(call.into())), update })
    }
    /// The pieces so far are void. ACP cannot take them back, so the client is told which ones they are.
    pub fn again(&mut self, why: &str) -> Vec<Tell> {
        let shown = std::mem::take(&mut self.shown);
        let (id, thought) = (self.id('r', self.n + 1), self.id('t', self.n + 1));
        self.tries += 1;
        self.pieces = true;
        let mut void = vec![];
        void.extend((shown.text > 0).then_some(id));
        void.extend((shown.thinking > 0).then_some(thought));
        let mark = meta("void", json!({ "messages": void, "toolCalls": shown.calls }));
        let mut out = vec![];
        for call in &shown.calls {
            self.calls.remove(call);
            let fields = ToolCallUpdateFields::new().status(ToolCallStatus::Failed).title("Not run: the reply broke off".to_owned());
            out.push(SessionUpdate::ToolCallUpdate(ToolCallUpdate::new(call.clone(), fields).meta(meta("void", json!(true)))).into());
        }
        let title = if shown.nothing() { "The model is asked again." } else { "The reply broke off and is void. The model is asked again." };
        out.push(match self.can.notices {
            true => SessionUpdate::Notice(Notice::new(NoticeSeverity::Warning, title).description(why.to_owned()).meta(mark)).into(),
            false => {
                let text = format!("\n\n[{title} {why}]\n\n");
                let c = chunk(&self.id('a', self.n + 1), &text).meta(mark);
                // Where it disturbs least: in the text only if there is some that is void.
                if shown.text > 0 { SessionUpdate::AgentMessageChunk(c) } else { SessionUpdate::AgentThoughtChunk(c) }.into()
            }
        });
        out
    }
    pub fn shortening(&mut self) -> Option<Tell> {
        if !self.can.compaction {
            return None;
        }
        let id = self.id('c', self.n + 1);
        self.compacting = Some(id.clone());
        Some(SessionUpdate::CompactionUpdate(CompactionUpdate::new(id, CompactionStatus::InProgress)).into())
    }
    /// The conversation is not being shortened any more.
    pub fn shortened(&mut self) -> Option<Tell> {
        let id = self.compacting.take()?;
        // No summary was saved, so nothing became of it.
        Some(SessionUpdate::CompactionUpdate(CompactionUpdate::new(id, CompactionStatus::Cancelled)).into())
    }

    pub fn entry(&mut self, e: &Entry, live: bool) -> Vec<Tell> {
        let mut out = vec![];
        match &e.item {
            Item::User { parts, from } => self.user(e.n, parts, from, &mut out),
            Item::Reply(r) => self.reply(e.n, r, &mut out),
            Item::Started { call } => out.extend(self.runs(call)),
            Item::Result { call, output } => out.extend(self.result(call, output)),
            Item::Sleeping { call, until, reason } => {
                self.runs(call);
                out.push(sleeping(call, *until, reason));
            }
            Item::Summary { text, .. } => {
                let id = self.compacting.take().unwrap_or_else(|| self.id('c', e.n));
                out.push(match self.can.compaction {
                    true => {
                        let done = CompactionUpdate::new(id, CompactionStatus::Completed).summary(vec![show::text(text)]);
                        SessionUpdate::CompactionUpdate(done).into()
                    }
                    false => say(&id, "The conversation was shortened. A summary takes the place of its older part.", meta("summary", json!(text))),
                });
            }
            Item::Plan { steps } => {
                let one = |s: &agent_core::Step| {
                    let state = match s.state {
                        StepState::Open => PlanEntryStatus::Pending,
                        StepState::Doing => PlanEntryStatus::InProgress,
                        StepState::Done => PlanEntryStatus::Completed,
                    };
                    PlanEntry::new(s.text.clone(), PlanEntryPriority::Medium, state)
                };
                out.push(SessionUpdate::Plan(Plan::new(steps.iter().map(one).collect())).into());
            }
            Item::Cleared { .. } => {}
            Item::End { end } => {
                self.calls.clear();
                self.order.clear();
                if let End::Failed { code, message } = end {
                    // Otherwise the client gets it as the error of its prompt.
                    let error = self.prompting && reason(end).is_none();
                    out.extend((!error).then(|| say(&self.id('e', e.n), message, meta("failed", json!(code)))));
                }
                self.prompting = false;
            }
        }
        self.n = e.n;
        self.shown = Shown::default();
        self.tries = 0;
        if live {
            self.pieces = true;
            out.extend(self.next_runs());
        }
        out
    }

    fn user(&mut self, n: u64, parts: &[Part], from: &Origin, out: &mut Vec<Tell>) {
        if n == self.own {
            self.prompting = true;
            return;
        }
        let blocks: Vec<ContentBlock> = parts.iter().filter_map(block).collect();
        let id = self.id('u', n);
        if *from == Origin::Parent {
            if self.can.subagents {
                let sender = self.parent.clone().map_or(MaybeUndefined::Undefined, |p| MaybeUndefined::Value(p.into()));
                out.push(SessionUpdate::SessionMessage(SessionMessage::new(id).sender_session_id(sender).content(blocks)).into());
            }
            return;
        }
        let mark = match from {
            Origin::Poke { id, turn, times } => Some(meta("poke", json!({ "id": id, "turn": turn, "times": times }))),
            _ => None,
        };
        let one = |b| SessionUpdate::UserMessageChunk(ContentChunk::new(b).message_id(Some(id.clone().into())).meta(mark.clone())).into();
        out.extend(blocks.into_iter().map(one));
    }
    fn reply(&mut self, n: u64, r: &Reply, out: &mut Vec<Tell>) {
        let shown = std::mem::take(&mut self.shown);
        for (all, had, letter) in [(&r.thinking, shown.thinking, 't'), (&r.text, shown.text, 'r')] {
            if let Some(rest) = all.get(had..).filter(|t| !t.is_empty()) {
                out.push(piece(&self.id(letter, n), rest, letter == 't'));
            }
        }
        for c in &r.calls {
            let told = self.calls.get(&c.id).is_some_and(|c| c.told);
            let hide = hidden(&c.name);
            self.calls.insert(c.id.clone(), Known { name: c.name.clone(), told: !hide, runs: false, done: false, output: String::new() });
            if !hide {
                out.push(self.call(c, told));
            }
        }
        // Questions and sleep run last.
        let last = |c: &&Call| c.name == "ask_user" || c.name == "sleep";
        let (late, first): (Vec<&Call>, Vec<&Call>) = r.calls.iter().partition(last);
        self.order = first.into_iter().chain(late).map(|c| c.id.clone()).collect();
    }
    fn call(&self, c: &Call, told: bool) -> Tell {
        let input = serde_json::from_str(&c.input).unwrap_or_else(|_| Value::String(c.input.clone()));
        let (title, places) = (show::title(&c.name, &input), show::places(self.folder.as_deref(), &c.name, &input));
        if told {
            let places = Some(places).filter(|p| !p.is_empty());
            let fields = ToolCallUpdateFields::new().title(title).locations(places).raw_input(input);
            return SessionUpdate::ToolCallUpdate(ToolCallUpdate::new(c.id.clone(), fields)).into();
        }
        let new = ToolCall::new(c.id.clone(), title).name(c.name.clone()).kind(show::kind(&c.name)).locations(places).raw_input(input);
        SessionUpdate::ToolCall(new).into()
    }
    fn runs(&mut self, call: &str) -> Option<Tell> {
        let c = self.calls.get_mut(call).filter(|c| c.told && !c.runs && !c.done)?;
        c.runs = true;
        let fields = ToolCallUpdateFields::new().status(ToolCallStatus::InProgress);
        Some(SessionUpdate::ToolCallUpdate(ToolCallUpdate::new(call.to_owned(), fields)).into())
    }
    /// Only tools that change something are saved as started. The others run in their order too, or at the same time.
    pub fn next_runs(&mut self) -> Option<Tell> {
        let next = self.order.iter().find(|id| self.calls.get(*id).is_some_and(|c| !c.done))?.clone();
        self.runs(&next)
    }
    fn result(&mut self, call: &str, o: &Output) -> Option<Tell> {
        let c = self.calls.get_mut(call).filter(|c| !c.done)?;
        c.done = true;
        c.output = String::new();
        if !c.told {
            return None;
        }
        let mut content = show::output(self.folder.as_deref(), &c.name, o);
        let state = o.show.as_ref();
        if let Some(id) = child(o).filter(|_| self.can.subagents) {
            content.push(ToolCallContent::Session(SessionReference::new(id.to_owned())));
        }
        let status = if o.failed { ToolCallStatus::Failed } else { ToolCallStatus::Completed };
        let mut u = ToolCallUpdate::new(call.to_owned(), ToolCallUpdateFields::new().status(status).content(content));
        for key in ["away", "shortened", "answers"] {
            if let Some(v) = state.and_then(|s| s.get(key)) {
                u = u.meta(meta(key, v.clone()));
            }
        }
        Some(SessionUpdate::ToolCallUpdate(u).into())
    }
}
pub fn sleeping(call: &str, until: i64, reason: &str) -> Tell {
    let u = ToolCallUpdate::new(call.to_owned(), ToolCallUpdateFields::new().status(ToolCallStatus::InProgress));
    SessionUpdate::ToolCallUpdate(u.meta(meta("sleep", json!({ "until": until, "reason": reason })))).into()
}
/// The plan is shown as a plan.
fn hidden(name: &str) -> bool {
    name == "update_plan"
}
/// The sub-agent that this call started.
pub fn child(o: &Output) -> Option<&str> {
    o.show.as_ref()?.get("session")?.as_str()
}

pub fn usage(r: &Reply, size: u64) -> Option<Tell> {
    let used = r.usage.input? + r.usage.output.unwrap_or(0);
    Some(Tell { key: Some(Key::Usage), update: SessionUpdate::UsageUpdate(UsageUpdate::new(used, size)) })
}

/// `None`: ACP has no reason for it, it is an error.
pub fn reason(end: &End) -> Option<StopReason> {
    match end {
        End::Done => Some(StopReason::EndTurn),
        End::Stopped => Some(StopReason::Cancelled),
        End::Failed { code, .. } => match code.as_str() {
            "model.refused" => Some(StopReason::Refusal),
            "model.length" | "limit.tokens" => Some(StopReason::MaxTokens),
            "limit.rounds" | "limit.time" => Some(StopReason::MaxTurnRequests),
            _ => None,
        },
    }
}

/// How a turn ended, for `_io.twodb/turn`.
pub fn put_end(params: &mut Value, end: &End) {
    if let Some(r) = reason(end) {
        params["stopReason"] = json!(r);
    }
    if let End::Failed { code, message } = end {
        params["error"] = json!({ "code": code, "message": message });
    }
}

const RESOURCE: (&str, &str) = ("<resource uri=\"", "\n</resource>");
const COMMAND: (&str, &str) = ("<command name=\"", "\n</command>");
/// A file that the client sent along, as the model gets it.
pub fn resource(uri: &str, text: &str) -> String {
    format!("{}{}\">\n{text}{}", RESOURCE.0, uri.replace('"', "%22"), RESOURCE.1)
}
pub fn is_resource(text: &str) -> bool {
    text.starts_with(RESOURCE.0)
}
/// What a command stands for. It comes after the line that the user wrote.
pub fn command(name: &str, prompt: &str) -> String {
    format!("{}{name}\">\n{prompt}{}", COMMAND.0, COMMAND.1)
}
/// As the client sent it. `None`: it is only for the model.
fn block(p: &Part) -> Option<ContentBlock> {
    let t = match p {
        Part::Image(i) => return Some(show::image(i)),
        Part::Text { text } => text,
    };
    let inside = |marks: (&str, &str)| t.strip_prefix(marks.0)?.strip_suffix(marks.1)?.split_once("\">\n");
    if inside(COMMAND).is_some() {
        return None;
    }
    Some(match inside(RESOURCE) {
        Some((uri, text)) => {
            let r = EmbeddedResourceResource::TextResourceContents(TextResourceContents::new(text, uri));
            ContentBlock::Resource(EmbeddedResource::new(r))
        }
        None => show::text(t),
    })
}
