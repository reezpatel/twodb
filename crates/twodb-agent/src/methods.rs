//! What an app can call. Only the owner of a chat sees it: `ChatRow` is `visible = "owner"`, and each method reads that row first.
use crate::{ChatAgent, Cx, chats::*, live, rows::{ChatRow, EntryRow}, run};
use agent_api::{Chat, ChatInfo, Chats, CommandInfo, Queued, RunsAgents};
use std::time::Duration;
use tokio::time::timeout;
use twodb_sdk::{Id, Out, PluginInfo, Registrar, Result, Row};

type C<P> = <P as PluginInfo>::Contract;
type Rows<P> = ChatRow<C<P>>;

const MOST_CHATS: u32 = 200;

/// For a plugin with methods of its own: only does the work. See [`create_chat`](crate::create_chat) and the others.
pub fn register_agents<P: ChatAgent>(r: &mut Registrar<P>) {
    r.table::<Rows<P>>();
    r.table::<EntryRow<C<P>>>();
    r.job(|cx: Cx<P>, j: <C<P> as RunsAgents>::Run| run::run(cx, j.into()));
}
/// Offers the methods of the chat, and does its work.
pub fn register<P: ChatAgent>(r: &mut Registrar<P>)
where
    P::Contract: Chats,
{
    register_agents(r);
    r.method(|cx: Cx<P>, _: <C<P> as Chats>::List| async move { list(&cx).await });
    r.stream(|cx: Cx<P>, _: <C<P> as Chats>::Watch, out| watch(cx, out));
    r.method(|cx: Cx<P>, q: <C<P> as Chats>::Create| async move { create_chat(&cx, q.into()).await });
    r.stream(|cx: Cx<P>, q: <C<P> as Chats>::Open, out| async move {
        let (id, after, most) = q.into();
        open(cx, id, after, most, out).await
    });
    r.method(|cx: Cx<P>, q: <C<P> as Chats>::Prompt| async move {
        let (id, new) = q.into();
        prompt(&cx, id, new).await
    });
    r.method(|cx: Cx<P>, q: <C<P> as Chats>::Answer| async move {
        let (id, question, given) = q.into();
        answer(&cx, id, question, given).await
    });
    r.method(|cx: Cx<P>, q: <C<P> as Chats>::Stop| async move { stop(&cx, q.into()).await });
    r.method(|cx: Cx<P>, q: <C<P> as Chats>::SendNow| async move { send_now(&cx, q.into()).await });
    r.method(|cx: Cx<P>, q: <C<P> as Chats>::ChangeQueue| async move {
        let (id, new): (Id<Chat>, Queued) = q.into();
        change_waiting(&cx, id, new).await
    });
    r.method(|cx: Cx<P>, q: <C<P> as Chats>::Seen| async move {
        let (id, n): (Id<Chat>, u64) = q.into();
        saw(&cx, id, n).await
    });
    r.method(|cx: Cx<P>, q: <C<P> as Chats>::Rename| async move {
        let (id, title): (Id<Chat>, String) = q.into();
        let title = line(&title);
        change(&cx, id, move |c| Ok(c.title = title)).await
    });
    r.method(|cx: Cx<P>, q: <C<P> as Chats>::Delete| async move { delete_chat(&cx, q.into()).await });
    r.method(|cx: Cx<P>, _: <C<P> as Chats>::Commands| async move {
        let one = |c: crate::Command| CommandInfo { name: c.name, description: c.description, hint: c.hint, prompt: true };
        Ok(P::commands(cx).await?.into_iter().map(one).collect())
    });
    r.method(|cx: Cx<P>, q: <C<P> as Chats>::Find| P::find(cx, q.into()));
}

async fn list<P: ChatAgent>(cx: &Cx<P>) -> Result<Vec<ChatInfo>> {
    // Without a user, everything would be seen.
    cx.user()?;
    let all = cx.db().all(Rows::<P>::query().order(Rows::<P>::USED.desc()).limit(MOST_CHATS)).await?;
    Ok(all.into_iter().map(ChatRow::info).collect())
}
async fn watch<P: ChatAgent>(cx: Cx<P>, mut out: Out<Vec<ChatInfo>>) -> Result<()> {
    let room = live::list(cx.scope().workspace, P::MANIFEST.id, cx.user()?);
    let mut news = room.listen().1;
    let mut told = None;
    loop {
        let all = list(&cx).await?;
        if told.as_ref() != Some(&all) {
            out.send(all.clone()).await?;
            told = Some(all);
        }
        let _ = timeout(LOOK, news.recv()).await;
        // Several changes at once are one.
        tokio::time::sleep(Duration::from_millis(50)).await;
        while !matches!(news.try_recv(), Err(tokio::sync::broadcast::error::TryRecvError::Empty | tokio::sync::broadcast::error::TryRecvError::Closed)) {}
    }
}
