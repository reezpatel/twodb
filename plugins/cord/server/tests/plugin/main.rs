//! The whole plugin, with people who are online, apps that were offline, and other plugins.
mod background;
mod calls;
mod chats;
mod live;
mod messages;
mod notifications;
mod offline;
mod privacy;
mod random;
mod threads;
mod unread;

use async_trait::async_trait;
use cord::{Cord, Pusher, Rooms};
use cord_api::*;
use cord_core::notify::Notification;
use std::{collections::{BTreeSet, HashMap}, sync::{LazyLock, Mutex}, time::Duration};
use twodb_sdk::{Cx, Error, FileId, Http, Id, Json, Result, Scope, UserId, WorkspaceId};
use twodb_sdk_test::{Caller, TestDevice, TestKernel, user};

const MINUTE: i64 = 60_000;
const DAY: i64 = 24 * 60 * MINUTE;

fn now() -> i64 {
    cord_core::now()
}
#[track_caller]
fn refused<X>(r: Result<X>, code: &str) -> Error {
    match r {
        Err(e) if e.code == code => e,
        Err(e) => panic!("{} instead of {code}: {e} {:?}", e.code, e.detail),
        Ok(_) => panic!("it worked instead of {code}"),
    }
}

/// Rooms in memory: who is in which.
#[derive(Default)]
struct MadeUp;
static ROOMS: LazyLock<Mutex<HashMap<String, BTreeSet<String>>>> = LazyLock::new(Mutex::default);
static CLOSED: LazyLock<Mutex<BTreeSet<String>>> = LazyLock::new(Mutex::default);
static BROKEN: LazyLock<Mutex<BTreeSet<String>>> = LazyLock::new(Mutex::default);
#[async_trait]
impl Rooms for MadeUp {
    fn address(&self) -> String {
        "wss://calls.test".into()
    }
    fn ticket(&self, room: &str, user: UserId, name: &str, _: i64) -> Result<String> {
        Ok(format!("{room}/{user}/{name}"))
    }
    async fn people(&self, _: &Http, room: &str) -> Result<Vec<String>> {
        if BROKEN.lock().unwrap().contains(room) {
            return Err(Error::internal("no answer"));
        }
        Ok(ROOMS.lock().unwrap().get(room).into_iter().flatten().cloned().collect())
    }
    async fn close(&self, _: &Http, room: &str) -> Result<()> {
        ROOMS.lock().unwrap().remove(room);
        CLOSED.lock().unwrap().insert(room.into());
        Ok(())
    }
}
/// As if this person's app connected.
fn enters(call: Id<CallRow>, who: &str) {
    ROOMS.lock().unwrap().entry(call.to_string()).or_default().insert(user(who).to_string());
}
fn vanishes(call: Id<CallRow>, who: &str) {
    ROOMS.lock().unwrap().entry(call.to_string()).or_default().remove(&user(who).to_string());
}

/// Remembers what was sent.
struct Remembers;
static SENT: LazyLock<Mutex<Vec<(WorkspaceId, Notification)>>> = LazyLock::new(Mutex::default);
#[async_trait]
impl Pusher for Remembers {
    async fn push(&self, cx: &Cx<Cord>, n: &Notification) -> Result<()> {
        SENT.lock().unwrap().push((cx.scope().workspace, n.clone()));
        Ok(())
    }
}

// Another plugin, which writes that something is done.
twodb_sdk::plugin!(Board, inline = "id = 'board'\nversion = '0.1.0'\nrequires = ['cord-api@^0.1']\nscope.spaces = 'none'");
mod board_api {
    use cord_api::ChatRow;
    use twodb_contract::prelude::*;
    contract!("board", methods = [Done]);
    #[method("board.done", public)]
    pub struct Done { pub chat: Id<ChatRow> }
    impl Returns for Done { type Output = (); type Error = Error; }
}
impl twodb_sdk::prelude::Plugin for Board {
    fn register(r: &mut twodb_sdk::prelude::Registrar<Self>) {
        r.method(async |cx: Cx<Board>, d: board_api::Done| cx.call(Post { chat: d.chat, text: "Ticket TT-42 is done".into(), id: None }).await.map(drop).map_err(Error::from));
    }
}

struct T {
    k: TestKernel,
}
impl T {
    /// With Asha, Ben, Cleo and Dan.
    async fn start() -> T {
        cord::use_rooms(MadeUp);
        cord::use_pusher(Remembers);
        let t = T { k: TestKernel::start(|k| k.plugin::<Cord>().plugin::<Board>()).await };
        for who in ["asha", "ben", "cleo", "dan"] {
            t.who(who).call(Start {}).await.unwrap();
        }
        t
    }
    fn who(&self, name: &str) -> Caller<'_> {
        self.k.as_user(name)
    }
    async fn phone(&self, name: &str) -> TestDevice<'_> {
        let mut d = self.k.device::<Contract>(name).await;
        d.sync().await;
        d
    }
    fn scope(&self, who: &str) -> Scope {
        Scope { workspace: self.k.workspace().id(), user: Some(user(who)), spaces: vec![], trace: Id::new() }
    }
    async fn direct(&self, a: &str, b: &str) -> Id<ChatRow> {
        self.who(a).call(OpenDirect { user: user(b) }).await.unwrap().chat.id
    }
    /// Made by the first.
    async fn group(&self, members: &[&str]) -> Id<ChatRow> {
        let id = Id::new();
        self.who(members[0]).call(CreateGroup { id, title: "Home".into(), members: members[1..].iter().map(|m| user(m)).collect() }).await.unwrap();
        id
    }
    async fn say(&self, who: &str, chat: Id<ChatRow>, text: &str) -> MessageRow {
        self.who(who).call(send(message(chat, who, text))).await.unwrap().message
    }
    async fn reply(&self, who: &str, top: &MessageRow, text: &str) -> MessageRow {
        self.who(who).call(send(MessageRow { thread_id: Some(top.id), ..message(top.chat_id, who, text) })).await.unwrap().message
    }
    async fn info(&self, who: &str, chat: Id<ChatRow>) -> ChatInfo {
        self.who(who).call(GetChat { id: chat }).await.unwrap()
    }
    /// What the chat shows, the oldest first.
    async fn chat(&self, who: &str, chat: Id<ChatRow>) -> Vec<String> {
        let mut all: Vec<_> = self.who(who).call(list(chat)).await.unwrap().messages.iter().map(|m| show(&m.message)).collect();
        all.reverse();
        all
    }
    async fn one(&self, who: &str, id: Id<MessageRow>) -> MessageInfo {
        let chat = self.rows(&format!("SELECT chat_id FROM cord__message WHERE id = '{id}'")).await[0].parse().unwrap();
        let thread = self.rows(&format!("SELECT coalesce(thread_id, id) FROM cord__message WHERE id = '{id}'")).await[0].parse().unwrap();
        self.who(who).call(ListMessages { thread: Some(thread), around: Some(id), ..list(chat) }).await.unwrap().messages.into_iter().find(|m| m.message.id == id).unwrap()
    }
    async fn sql(&self, sql: &str) {
        let text = sql.to_string();
        self.k.workspace().transaction(move |c| c.execute_batch(&text).map_err(Error::internal)).await.unwrap_or_else(|e| panic!("{sql}: {:?}", e.detail));
    }
    /// The first column of each row, as text.
    async fn rows(&self, sql: &str) -> Vec<String> {
        let text = sql.to_string();
        let read = move |c: &twodb_sdk::runtime::Connection| {
            let mut q = c.prepare(&text).map_err(Error::internal)?;
            let rows = q.query_map([], |r| r.get::<_, Option<String>>(0)).map_err(Error::internal)?;
            rows.map(|r| r.map(|r| r.unwrap_or("null".into())).map_err(Error::internal)).collect::<Result<Vec<_>>>()
        };
        self.k.workspace().transaction(read).await.unwrap_or_else(|e| panic!("{sql}: {:?}", e.detail))
    }
    async fn count(&self, from: &str) -> usize {
        self.rows(&format!("SELECT CAST(count(*) AS TEXT) FROM cord__{from}")).await[0].parse().unwrap()
    }
    /// Everything that has a time becomes older.
    async fn pass(&self, ms: i64) {
        let all = [("message", "sent_at"), ("reaction", "at"), ("chat", "created_at"), ("member", "joined_at"), ("call", "started_at"), ("call", "answered_at"), ("call_side", "away_since"), ("forwarded", "at")];
        self.sql(&all.map(|(t, c)| format!("UPDATE cord__{t} SET {c} = {c} - {ms} WHERE {c} > 0")).join(";")).await;
    }
    /// Does all work that is due. None may fail.
    async fn work(&self) -> Vec<String> {
        let done = self.k.run_jobs().await;
        for (name, e) in &done {
            assert_eq!(*e, None, "{name}");
        }
        done.into_iter().map(|d| d.0).collect()
    }
    async fn later(&self, time: Duration) -> Vec<String> {
        self.k.wait(time);
        self.work().await
    }
    async fn night(&self) {
        // A schedule counts from the time it was first seen.
        self.work().await;
        assert!(self.later(Duration::from_secs(86_400)).await.contains(&"tidy".to_string()));
    }
    /// What was sent since the last time, as `who:kind:title|text`.
    async fn sent(&self) -> Vec<String> {
        self.work().await;
        let names: HashMap<_, _> = ["asha", "ben", "cleo", "dan"].iter().map(|n| (user(n), *n)).collect();
        let show = |n: &Notification| format!("{}:{:?}:{}|{}", names.get(&n.user).unwrap_or(&"?"), n.kind, n.title, n.text);
        let mut all: Vec<_> = self.sent_rows().iter().map(show).collect();
        all.sort();
        all
    }
    fn sent_rows(&self) -> Vec<Notification> {
        let here = self.k.workspace().id();
        SENT.lock().unwrap().extract_if(.., |s| s.0 == here).map(|s| s.1).collect()
    }
    /// The files of an app: asks for a link, sends it, says that it is there.
    async fn upload(&self, who: &str, a: &AttachmentRow, bytes: &[u8]) {
        let link = self.k.kernel().upload_link(self.file(who, a), bytes.len() as u64, &a.kind).await.unwrap();
        self.k.files().upload(&link, bytes.to_vec()).unwrap();
        self.k.kernel().upload_finished(self.file(who, a)).await.unwrap();
        self.who(who).call(Uploaded { attachment: a.id }).await.unwrap();
    }
    fn file(&self, who: &str, a: &AttachmentRow) -> twodb_kernel::FileOf {
        twodb_kernel::FileOf { user: user(who), workspace: self.k.workspace().id(), table: "cord__attachment".into(), key: vec![a.id.to_string()], file: a.file.unwrap() }
    }
}

fn message(chat: Id<ChatRow>, who: &str, text: &str) -> MessageRow {
    MessageRow {
        id: Id::new(), chat_id: chat, number: None, thread_id: None, also_in_chat: false, quote_id: None, sender_id: user(who), kind: "text".into(), text: text.into(), call_id: None, notice: Json(None),
        forwarded: false, via: None, sent_at: now(), edited_at: None, deleted_at: None,
    }
}
fn send(message: MessageRow) -> SendMessage {
    SendMessage { message, attachments: vec![] }
}
fn attachment(m: &MessageRow, kind: &str, size: i64) -> AttachmentRow {
    AttachmentRow {
        id: Id::new(), chat_id: m.chat_id, message_id: m.id, file: Some(FileId::new()), name: "a file".into(), kind: kind.into(), size, width: None, height: None, millis: None, preview: String::new(),
        place: "a0".into(), arrived: false,
    }
}
fn list(chat: Id<ChatRow>) -> ListMessages {
    ListMessages { chat, thread: None, before: None, after: None, around: None, count: 0 }
}
fn find(text: &str) -> Search {
    Search { text: text.into(), chat: None, sender: None, after: None, count: 0 }
}
fn texts(p: &MessagePage) -> Vec<&str> {
    p.messages.iter().map(|m| &*m.message.text).collect()
}
fn name_of(id: UserId) -> &'static str {
    ["asha", "ben", "cleo", "dan"].into_iter().find(|n| user(n) == id).unwrap_or("?")
}
fn show(m: &MessageRow) -> String {
    let by = name_of(m.sender_id);
    match &m.notice.0 {
        _ if m.deleted_at.is_some() => format!("{by} deleted"),
        _ if m.kind == "call" => format!("{by} called"),
        None => format!("{by}: {}", m.text),
        Some(Notice::Created) => format!("{by} created"),
        Some(Notice::Added { user }) => format!("{by} added {}", name_of(*user)),
        Some(Notice::Removed { user }) => format!("{by} removed {}", name_of(*user)),
        Some(Notice::Left) => format!("{by} left"),
        Some(Notice::Titled { title }) => format!("{by} titled {title}"),
        Some(Notice::Pictured) => format!("{by} pictured"),
        Some(Notice::MadeAdmin { user }) => format!("{by} made {} admin", name_of(*user)),
        Some(Notice::Pinned { .. }) => format!("{by} pinned"),
    }
}
fn codes(r: &twodb_sdk_test::Report) -> Vec<String> {
    let mut all: Vec<_> = r.refused.iter().map(|r| format!("{} {}", r.table.trim_start_matches("cord__"), r.code)).collect();
    all.sort();
    all
}
fn mine(chat: Id<ChatRow>, who: &str) -> MyChatRow {
    cord_core::chats::new_mine(user(who), chat, 0)
}
fn wants(who: &str) -> PreferenceRow {
    cord_core::people::standard(user(who))
}
/// Rows an app makes offline.
fn direct_row(a: &str, b: &str, by: &str) -> ChatRow {
    let (one, two) = (user(a).min(user(b)), user(a).max(user(b)));
    ChatRow { id: direct_chat(one, two), kind: "direct".into(), one: Some(one), two: Some(two), title: String::new(), about: String::new(), picture: None, who_writes: "all".into(), created_by: user(by), created_at: now() }
}
fn group_row(by: &str) -> ChatRow {
    ChatRow { id: Id::new(), kind: "group".into(), one: None, two: None, title: "Offline".into(), about: String::new(), picture: None, who_writes: "all".into(), created_by: user(by), created_at: now() }
}
fn member_row(chat: Id<ChatRow>, who: &str, by: &str, admin: bool) -> MemberRow {
    MemberRow { chat_id: chat, user_id: user(who), admin, added_by: user(by), joined_at: now() }
}
