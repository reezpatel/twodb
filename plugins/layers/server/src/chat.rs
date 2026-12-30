//! The chat of a board. Everybody who sees the board shares it, so each method first looks at the board.
use crate::{Cx, Layers, Tx, agent, boards, invalid, live, tables::SetupRow};
use layers_api::*;
use twodb_agent::{ChatAgent, Command};
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Layers>) {
    r.method(async |cx: Cx, q: GetChat| there(&cx, q.board).await);
    r.stream(open);
    r.method(prompt);
    r.method(async |cx: Cx, q: AnswerChat| {
        let chat = there(&cx, q.board).await?.id;
        twodb_agent::answer(&cx, chat, q.question, q.answers).await
    });
    r.method(async |cx: Cx, q: StopChat| {
        let chat = there(&cx, q.board).await?.id;
        twodb_agent::stop(&cx, chat).await
    });
    r.method(async |cx: Cx, q: SendChatNow| {
        let chat = there(&cx, q.board).await?.id;
        twodb_agent::send_now(&cx, chat).await
    });
    r.method(async |cx: Cx, q: ChangeChatQueue| {
        let chat = there(&cx, q.board).await?.id;
        let parts = if q.parts.is_empty() { q.parts } else { signed(&cx, q.parts).await? };
        twodb_agent::change_waiting(&cx, chat, agent_api::Queued { id: q.message, parts }).await
    });
    r.method(async |cx: Cx, q: ClearChat| {
        let chat = there(&cx, q.board).await?.id;
        twodb_agent::delete_chat(&cx, chat).await?;
        cx.db().tx(move |tx| live::tell(tx, q.board, News::Chat)).await
    });
    r.method(agent::setup);
    r.method(save);
}
/// The chat and its board have the same id.
pub fn chat_of(board: Id<Board>) -> Result<Id<Chat>> {
    board.to_string().parse().map_err(Error::internal)
}
pub fn board_of(chat: Id<Chat>) -> Result<Id<Board>> {
    chat.to_string().parse().map_err(Error::internal)
}
/// Makes it, if nobody has looked at it yet.
async fn there(cx: &Cx, board: Id<Board>) -> Result<ChatInfo> {
    let chat = chat_of(board)?;
    cx.db().tx(move |tx| {
        boards::board(tx, board)?;
        twodb_agent::create_chat_in::<Layers>(tx, chat, "")
    }).await
}
async fn open(cx: Cx, q: OpenChat, out: Out<OpenPiece>) -> Result<()> {
    let chat = there(&cx, q.board).await?.id;
    twodb_agent::open(cx, chat, q.after, q.most, out).await
}
/// All read the same conversation, so each message says who wrote it.
async fn signed(cx: &Cx, mut parts: Vec<PromptPart>) -> Result<Vec<PromptPart>> {
    let me = cx.user()?;
    let name = cx.members().await?.into_iter().find(|m| m.user == me).map(|m| m.name).unwrap_or_default();
    let before = format!("{name}: ");
    if let Some(PromptPart::Text { text }) = parts.first_mut()
        && !name.is_empty()
        && !text.trim().is_empty()
        && !text.starts_with(&before)
        // A saved prompt, which is only found at the start.
        && !text.trim_start().starts_with('/')
    {
        text.insert_str(0, &before);
    }
    Ok(parts)
}
async fn prompt(cx: Cx, q: PromptChat) -> Result<ChatInfo> {
    let chat = there(&cx, q.board).await?.id;
    cx.db().tx(move |tx| boards::open(tx, q.board).map(drop)).await?;
    if q.parts.iter().any(|p| !matches!(p, PromptPart::Text { .. })) {
        return Err(invalid("The agent of a board only takes text."));
    }
    if q.parts.iter().all(|p| matches!(p, PromptPart::Text { text } if text.trim().is_empty())) {
        return Err(invalid("The message is empty."));
    }
    let parts = signed(&cx, q.parts).await?;
    twodb_agent::prompt(&cx, chat, agent_api::Queued { id: q.message, parts }).await
}
pub fn setup_id(board: Option<Id<Board>>) -> Id<SetupRow> {
    Id::derived("layers.setup", &board.map_or_else(|| "workspace".into(), |b| b.to_string()))
}
async fn save(cx: Cx, q: SaveAgent) -> Result<()> {
    let config = agent::checked(q.config)?;
    cx.db().tx(move |tx| {
        if let Some(b) = q.board {
            boards::board(tx, b)?;
        }
        put(tx, setup_id(q.board), &config)
    }).await
}
fn put(tx: &Tx, id: Id<SetupRow>, config: &AgentConfig) -> Result<()> {
    let text = serde_json::to_string(config).map_err(Error::internal)?;
    match tx.get::<SetupRow>(&id)? {
        Some(_) => tx.edit(&id, |r: &mut SetupRow| r.config = text).map(drop),
        None => tx.insert(&SetupRow { id, config: text }),
    }
}

impl ChatAgent for Layers {
    async fn settings(cx: Cx, chat: Id<Chat>) -> Result<twodb_agent::Settings> {
        agent::settings(cx, board_of(chat)?).await
    }
    async fn commands(_: Cx) -> Result<Vec<Command>> {
        Ok(agent::commands())
    }
    fn changed(tx: &Tx, c: &twodb_agent::Changed) -> Result<()> {
        live::tell(tx, board_of(c.chat)?, News::Chat)
    }
}
