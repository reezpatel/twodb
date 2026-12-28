#![doc = include_str!("../README.md")]
mod agent;
mod changed;
mod glance;
mod mcp;
mod messages;
mod niris;
mod press;
mod settings;
mod tables;
mod tools;
mod words;

use membrain_api::*;
use serde::Serialize;
use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Membrain, "../plugin.toml");

type Cx = twodb_sdk::prelude::Cx<Membrain>;
type Tx<'a> = twodb_sdk::prelude::Tx<'a, Membrain>;

const DAY: i64 = 24 * 60 * 60 * 1000;

impl Plugin for Membrain {
    fn register(r: &mut Registrar<Self>) {
        use tables::*;
        r.table::<NoraRow>();
        r.table::<MessageRow>();
        r.table::<ImageRow>();
        r.table::<NiriRow>();
        r.table::<SurfaceRow>();
        r.table::<BodyRow>();
        r.table::<PressRow>();
        r.table::<CommandRow>();
        r.table::<PreferenceRow>();
        r.table::<ItemRow>();
        r.table::<CallRow>();
        r.table::<TokensRow>();
        twodb_agent::register_agents(r);
        messages::register(r);
        niris::register(r);
        glance::register(r);
        press::register(r);
        settings::register(r);
        tools::commands::register(r);
        r.stream(watch);
        r.job(notify);
    }
}

fn error(code: &'static str, message: impl Into<std::borrow::Cow<'static, str>>) -> Error {
    Error::new(code, message)
}
fn missing() -> Error {
    error("membrain.not_found", "This does not exist any more.")
}
fn wrong(message: impl Into<std::borrow::Cow<'static, str>>) -> Error {
    error("membrain.wrong", message)
}
/// The name of an enum without fields, as it is in JSON.
fn text_of(v: impl Serialize) -> String {
    match serde_json::to_value(v) {
        Ok(serde_json::Value::String(s)) => s,
        _ => String::new(),
    }
}
fn read_text<T: serde::de::DeserializeOwned>(s: &str) -> Result<T> {
    serde_json::from_value(s.into()).map_err(Error::internal)
}
/// The same bytes, as the id of something else.
fn same<A, B>(id: Id<A>) -> Id<B> {
    Id::from_bytes(id.to_bytes())
}
fn nora_chat(user: UserId) -> Id<Chat> {
    Id::derived("membrain.nora", &user.to_string())
}
/// The conversation of Nora or a Niri.
fn chat_of(user: UserId, niri: Option<Id<Niri>>) -> Id<Chat> {
    niri.map_or_else(|| nora_chat(user), same)
}

async fn watch(cx: Cx, _: Watch, mut out: Out<News>) -> Result<()> {
    let mut news = cx.listen::<News>()?;
    out.send(News::All).await?;
    loop {
        let n = match tokio::time::timeout(Duration::from_secs(20), news.next()).await {
            Err(_) => News::Still,
            Ok(Heard::Missed) => News::All,
            Ok(Heard::News(n)) => n,
        };
        out.send(n).await?;
    }
}

/// What the service worker of the website gets.
#[derive(Serialize)]
struct Note<'a> {
    title: &'a str,
    body: &'a str,
    page: &'a str,
    workspace: WorkspaceId,
}
/// Whoever has the app before their eyes needs none: it only listens then.
async fn notify(cx: Cx, q: Notify) -> Result<()> {
    if cx.listening().contains(&q.user) {
        return Ok(());
    }
    let note = Note { title: &q.title, body: &q.body, page: &q.page, workspace: cx.scope().workspace };
    cx.push(q.user, Push::new(&note).urgent().replaces(q.page.clone())).await.map(drop)
}
