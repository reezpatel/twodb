//! What an app can call. Only the owner of a chat sees it: `ChatRow` is `visible = "owner"`, and each method reads that row first.
use crate::{ChatAgent, Cx, fold::{self, Fold}, live::{self, News}, missing, now, rows::{ChatRow, EntryRow}, run, store, wrong};
use agent_api::{Answered, Chat, ChatInfo, Chats, CommandInfo, OpenPiece, Queued, Status};
use std::time::Duration;
use tokio::{sync::broadcast::error::RecvError, time::timeout};
use twodb_sdk::{Error, Id, Out, PluginInfo, Registrar, Result, Row, Tx};

type C<P> = <P as PluginInfo>::Contract;
type Rows<P> = ChatRow<C<P>>;

const MOST_CHATS: u32 = 200;
const MOST_WAITING: usize = 50;
const LONGEST: usize = 100_000;
const KNOWN: usize = 100;
/// So many entries at once.
const PIECE: usize = 200;
/// An app notices that the connection is gone. Also looks again, in case that something was not heard.
const LOOK: Duration = Duration::from_secs(20);

/// Offers the methods of the chat, and does its work.
pub fn register<P: ChatAgent>(r: &mut Registrar<P>) {
    r.table::<Rows<P>>();
    r.table::<EntryRow<C<P>>>();
    r.job(|cx: Cx<P>, j: <C<P> as Chats>::Run| run::run(cx, j.into()));
    r.method(|cx: Cx<P>, _: <C<P> as Chats>::List| async move { list(&cx).await });
    r.stream(|cx: Cx<P>, _: <C<P> as Chats>::Watch, out| watch(cx, out));
    r.method(|cx: Cx<P>, q: <C<P> as Chats>::Create| create(cx, q.into()));
    r.stream(|cx: Cx<P>, q: <C<P> as Chats>::Open, out| open(cx, q.into(), out));
    r.method(|cx: Cx<P>, q: <C<P> as Chats>::Prompt| prompt(cx, q.into()));
    r.method(|cx: Cx<P>, q: <C<P> as Chats>::Answer| answer(cx, q.into()));
    r.method(|cx: Cx<P>, q: <C<P> as Chats>::Stop| stop(cx, q.into(), true));
    r.method(|cx: Cx<P>, q: <C<P> as Chats>::SendNow| stop(cx, q.into(), false));
    r.method(|cx: Cx<P>, q: <C<P> as Chats>::ChangeQueue| async move {
        let (id, new): (Id<Chat>, Queued) = q.into();
        checked(&new, true)?;
        let parts = new.parts;
        change(&cx, id, move |c| match c.now.0.queue.iter().position(|q| q.id == new.id) {
            None => Err(wrong("This message was sent already.")),
            Some(at) if parts.is_empty() => Ok(drop(c.now.0.queue.remove(at))),
            Some(at) => Ok(c.now.0.queue[at].parts = parts),
        })
        .await
    });
    r.method(|cx: Cx<P>, q: <C<P> as Chats>::Seen| async move {
        let (id, n): (Id<Chat>, u64) = q.into();
        change(&cx, id, move |c| Ok(c.seen = c.seen.max(i64::try_from(n).unwrap_or(0).min(c.last)))).await
    });
    r.method(|cx: Cx<P>, q: <C<P> as Chats>::Rename| async move {
        let (id, title): (Id<Chat>, String) = q.into();
        let title = line(&title);
        change(&cx, id, move |c| Ok(c.title = title)).await
    });
    r.method(|cx: Cx<P>, q: <C<P> as Chats>::Delete| delete(cx, q.into()));
    r.method(|_: Cx<P>, _: <C<P> as Chats>::Commands| async move {
        let one = |c: crate::Command| CommandInfo { name: c.name.into(), description: c.description.into(), hint: c.hint.map(Into::into), prompt: true };
        Ok(P::commands().into_iter().map(one).collect())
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
fn tell<P: ChatAgent>(cx: &Cx<P>, id: Id<Chat>) {
    live::chat(cx.scope().workspace, id).saved();
    if let Ok(user) = cx.user() {
        live::list(cx.scope().workspace, P::MANIFEST.id, user).saved();
    }
}

async fn create<P: ChatAgent>(cx: Cx<P>, id: Id<Chat>) -> Result<ChatInfo> {
    let row = Rows::<P>::new(id, cx.user()?, now());
    let made = cx
        .db()
        .tx(move |tx| {
            if let Some(old) = tx.get::<Rows<P>>(&id)? {
                return Ok(old);
            }
            tx.insert(&row)?;
            Ok::<_, Error>(row)
        })
        .await?;
    tell(&cx, id);
    Ok(made.info())
}

async fn edit<P: ChatAgent, T: Send + 'static>(cx: &Cx<P>, id: Id<Chat>, f: impl FnOnce(&Tx<P>, &mut Rows<P>) -> Result<T> + Send + 'static) -> Result<(T, ChatInfo)> {
    let done = cx
        .db()
        .tx(move |tx| {
            let mut row = tx.get::<Rows<P>>(&id)?.ok_or_else(missing)?;
            let t = f(tx, &mut row)?;
            let new = row.clone();
            tx.edit(&id, move |r| *r = new)?;
            Ok::<_, Error>((t, row.info()))
        })
        .await?;
    tell(cx, id);
    Ok(done)
}
async fn change<P: ChatAgent>(cx: &Cx<P>, id: Id<Chat>, f: impl FnOnce(&mut Rows<P>) -> Result<()> + Send + 'static) -> Result<()> {
    edit(cx, id, move |_, c| f(c)).await.map(drop)
}

fn line(text: &str) -> String {
    text.trim().lines().next().unwrap_or_default().trim().chars().take(100).collect()
}
fn checked(q: &Queued, may_be_empty: bool) -> Result<()> {
    if q.id.is_empty() || q.id.len() > 100 {
        return Err(wrong("The id of the message is wrong."));
    }
    let text = run::as_text(&q.parts);
    if text.len() > LONGEST {
        return Err(wrong("The message is too long."));
    }
    if text.trim().is_empty() && !(may_be_empty && q.parts.is_empty()) {
        return Err(wrong("The message is empty."));
    }
    Ok(())
}
async fn prompt<P: ChatAgent>(cx: Cx<P>, (id, new): (Id<Chat>, Queued)) -> Result<ChatInfo> {
    checked(&new, false)?;
    let done = edit(&cx, id, move |tx, c| {
        let n = &mut c.now.0;
        if n.known.contains(&new.id) {
            return Ok(());
        }
        if n.queue.len() >= MOST_WAITING {
            return Err(wrong("Too many messages wait already."));
        }
        if c.title.is_empty() {
            c.title = line(&run::as_text(&new.parts));
        }
        n.known.push(new.id.clone());
        n.known.drain(..n.known.len().saturating_sub(KNOWN));
        n.queue.push(new);
        n.hold = false;
        if let Some(q) = n.question.take() {
            // Whoever writes instead of answering wants to go on with that.
            n.answer = Some((q.question, q.fields.iter().map(|_| agent_core::Answer::Skipped).collect()));
        }
        if !matches!(n.status, Some(Status::Working)) {
            (n.status, n.about) = (Some(Status::Working), None);
        }
        c.used = now();
        tx.enqueue(run::job::<P>(id))
    })
    .await?;
    Ok(done.1)
}
async fn answer<P: ChatAgent>(cx: Cx<P>, (id, question, given): (Id<Chat>, String, Vec<Answered>)) -> Result<()> {
    if given.iter().map(|a| a.own.len() + a.chosen.iter().map(String::len).sum::<usize>()).sum::<usize>() > LONGEST {
        return Err(wrong("The answer is too long."));
    }
    let done = edit(&cx, id, move |tx, c| {
        let n = &mut c.now.0;
        let card = n.question.take_if(|q| q.question == question).ok_or_else(|| Error::new("chat.question_over", "This question is not open any more."))?;
        n.answer = Some((question, fold::answers(&card, &given)));
        (n.status, n.about) = (Some(Status::Working), None);
        tx.enqueue(run::job::<P>(id))
    });
    done.await.map(drop)
}
/// `hold`: what waits stays. Otherwise it is sent.
async fn stop<P: ChatAgent>(cx: Cx<P>, id: Id<Chat>, hold: bool) -> Result<()> {
    let done = edit(&cx, id, move |tx, c| {
        let n = &mut c.now.0;
        n.hold = hold;
        // Without anything to do, there is nothing to stop.
        n.stop = matches!(n.status, Some(Status::Working | Status::Waiting));
        if n.stop || n.sends() {
            tx.enqueue(run::job::<P>(id))?;
        }
        Ok(())
    });
    done.await.map(drop)
}
async fn delete<P: ChatAgent>(cx: Cx<P>, id: Id<Chat>) -> Result<()> {
    cx.db()
        .tx(move |tx| {
            // Not there, or not theirs.
            if tx.get::<Rows<P>>(&id)?.is_none() {
                return Ok(());
            }
            for e in tx.all(EntryRow::<C<P>>::query().filter(EntryRow::<C<P>>::CHAT.eq(id)))? {
                tx.delete::<EntryRow<C<P>>>(&e.id)?;
            }
            tx.delete::<Rows<P>>(&id)
        })
        .await?;
    tell(&cx, id);
    Ok(())
}

async fn open<P: ChatAgent>(cx: Cx<P>, (id, after, most): (Id<Chat>, u64, Option<u32>), mut out: Out<OpenPiece>) -> Result<()> {
    cx.user()?;
    let there = async || cx.db().get::<Rows<P>>(id).await.map(|r| r.is_some());
    if !there().await? {
        return Err(missing());
    }
    let room = live::chat(cx.scope().workspace, id);
    let (mut fold, mut ready) = (Fold::default(), false);
    'again: loop {
        // First listen, then look: what comes in between is there twice, but not missing.
        let (mut now, mut news) = room.listen();
        loop {
            if !there().await? {
                return Ok(());
            }
            let mut new = vec![];
            for e in store::all(&cx, id, fold.read).await? {
                new.extend(fold.add(&e));
            }
            new.retain(|e| e.n > after);
            if !ready {
                new.drain(..new.len().saturating_sub(most.map_or(usize::MAX, |m| m as usize)));
            }
            for p in new.chunks(PIECE) {
                out.send(OpenPiece::Log { first: p[0].n, entries: p.to_vec() }).await?;
            }
            for p in now.drain(..) {
                // Whoever is slow has a part of it already.
                if ready && let OpenPiece::Live { of, .. } = &p {
                    out.send(OpenPiece::Void { of: vec![of.clone()] }).await?;
                }
                out.send(p).await?;
            }
            if !std::mem::replace(&mut ready, true) {
                out.send(OpenPiece::Ready).await?;
            }
            loop {
                match timeout(LOOK, news.recv()).await {
                    Ok(Ok(News::Piece(p))) => out.send(p).await?,
                    Ok(Ok(News::Saved)) => break,
                    Ok(Err(RecvError::Lagged(_) | RecvError::Closed)) => continue 'again,
                    Err(_) => {
                        // So that a broken connection is noticed.
                        out.send(OpenPiece::Void { of: vec![] }).await?;
                        break;
                    }
                }
            }
        }
    }
}
