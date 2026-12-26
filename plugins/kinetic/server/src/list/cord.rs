use super::*;
use cord_api as api;
use twodb_contract::data;

#[data]
struct NewMessage {
    chat: Id<api::ChatRow>,
    /// Bold, italic, lists, code and links as in Markdown.
    text: String,
}
#[data]
struct Written {
    message: Id<api::MessageRow>,
}
#[data]
struct LastMessages {
    chat: Id<api::ChatRow>,
    /// 50 unless given, at most 100.
    #[serde(default)]
    count: Option<u32>,
}

pub async fn chats(cx: Cx, _: Value) -> Result<Vec<Choice>> {
    let (me, all) = (cx.user()?, cx.call(api::Start {}).await?);
    let name = |u: UserId| all.people.iter().find(|p| p.id == u).map_or("Somebody", |p| &p.name).to_string();
    Ok(all
        .chats
        .iter()
        .map(|c| {
            let chat = &c.chat;
            let other = [chat.one, chat.two].into_iter().flatten().find(|u| *u != me).or(chat.one);
            choice(chat.id, if chat.kind == "direct" { other.map_or("Somebody".into(), name) } else { chat.title.clone() })
        })
        .collect())
}
pub fn actions() -> Vec<Action> {
    vec![
        action("cord.post", "Write in a chat", "As whoever publishes the workflow", async |cx: Cx, i: NewMessage, seed| {
            let message = cx.call(api::Post { chat: i.chat, text: i.text, id: Some(Id::derived("kinetic.message", &seed)) }).await?;
            Ok(Written { message })
        })
        .safe()
        .choices("chat", chats),
        action("cord.message.list", "Get messages", "The last ones of a chat", async |cx: Cx, i: LastMessages, _| {
            Ok(cx.call(api::ListMessages { chat: i.chat, thread: None, before: None, after: None, around: None, count: i.count.unwrap_or(50) }).await?)
        })
        .reads_only()
        .choices("chat", chats),
    ]
}
pub fn events() -> Vec<Happening> {
    vec![
        event("Message sent", "In a chat of whoever publishes the workflow. Chats belong to no space", async |cx: Cx, e: api::MessageSent| Ok((cx.call(api::GetMessage { id: e.message }).await?, None))),
        event("Call ended", "In a chat of whoever publishes the workflow. Chats belong to no space", async |cx: Cx, e: api::CallEnded| {
            let all = cx.call(api::ListCalls { missed: false, after: None, count: 100 }).await?.calls;
            Ok((all.into_iter().find(|c| c.id == e.call).ok_or_else(crate::missing)?, None))
        }),
    ]
}
