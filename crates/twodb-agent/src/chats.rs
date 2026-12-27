//! What a plugin can do with chats. Its own methods use these, and `chat_contract!` offers them to apps. Those that end with `_in` work in a
//! transaction of the plugin; call [`told`] once it is saved.
use crate::{ChatAgent, Cx, fold::{self, Fold}, live::{self, News}, missing, now, rows::ChatRow, run, store, wrong};
use agent_api::{Answered, Chat, ChatInfo, LogEntry, LogItem, OpenPiece, PromptPart, Queued, Status};
use std::time::Duration;
use tokio::{sync::broadcast::error::RecvError, time::timeout};
use twodb_sdk::{Error, Id, Out, PluginInfo, Result, Row, Tx};

type C<P> = <P as PluginInfo>::Contract;
type Rows<P> = ChatRow<C<P>>;

const MOST_WAITING: usize = 50;
const LONGEST: usize = 100_000;
const KNOWN: usize = 100;
/// So many entries at once.
const PIECE: usize = 200;
/// An app notices that the connection is gone. Also looks again, in case that something was not heard.
pub(crate) const LOOK: Duration = Duration::from_secs(20);

/// The agent and all windows look again. After a transaction with a function that ends with `_in`.
pub fn told<P: ChatAgent>(cx: &Cx<P>, id: Id<Chat>) {
    live::chat(cx.scope().workspace, id).saved();
    if let Ok(user) = cx.user() {
        live::list(cx.scope().workspace, P::MANIFEST.id, user).saved();
    }
}

/// A chat of this user. If it is there already, nothing happens.
pub fn create_chat_in<P: ChatAgent>(tx: &Tx<P>, id: Id<Chat>, title: &str) -> Result<ChatInfo> {
    if let Some(old) = tx.get::<Rows<P>>(&id)? {
        return Ok(old.info());
    }
    let mut row = Rows::<P>::new(id, tx.user()?, now());
    row.title = line(title);
    tx.insert(&row)?;
    Ok(row.info())
}
pub async fn create_chat<P: ChatAgent>(cx: &Cx<P>, id: Id<Chat>) -> Result<ChatInfo> {
    let made = cx.db().tx(move |tx| create_chat_in(tx, id, "")).await?;
    told(cx, id);
    Ok(made)
}
pub async fn chat_info<P: ChatAgent>(cx: &Cx<P>, id: Id<Chat>) -> Result<Option<ChatInfo>> {
    cx.user()?;
    Ok(cx.db().get::<Rows<P>>(id).await?.map(ChatRow::info))
}

pub(crate) fn edit_in<P: ChatAgent, T>(tx: &Tx<P>, id: Id<Chat>, f: impl FnOnce(&mut Rows<P>) -> Result<T>) -> Result<(T, ChatInfo)> {
    let mut row = tx.get::<Rows<P>>(&id)?.ok_or_else(missing)?;
    let t = f(&mut row)?;
    let new = row.clone();
    tx.edit(&id, move |r| *r = new)?;
    store::changed::<P>(tx, &row, &[], &[])?;
    Ok((t, row.info()))
}
pub(crate) async fn change<P: ChatAgent>(cx: &Cx<P>, id: Id<Chat>, f: impl FnOnce(&mut Rows<P>) -> Result<()> + Send + 'static) -> Result<()> {
    cx.db().tx(move |tx| edit_in(tx, id, f)).await?;
    told(cx, id);
    Ok(())
}

pub(crate) fn line(text: &str) -> String {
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
    let only_text = q.parts.iter().all(|p| !matches!(p, PromptPart::Upload { .. }));
    if text.trim().is_empty() && only_text && !(may_be_empty && q.parts.is_empty()) {
        return Err(wrong("The message is empty."));
    }
    Ok(())
}

/// Waits in the queue if the agent works. An id that was sent before counts once.
pub fn prompt_in<P: ChatAgent>(tx: &Tx<P>, id: Id<Chat>, new: Queued) -> Result<ChatInfo> {
    checked(&new, false)?;
    let (is_new, info) = edit_in(tx, id, move |c| {
        let n = &mut c.now.0;
        if n.known.contains(&new.id) {
            return Ok(false);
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
        Ok(true)
    })?;
    if is_new {
        tx.enqueue(run::job::<P>(id))?;
    }
    Ok(info)
}
pub async fn prompt<P: ChatAgent>(cx: &Cx<P>, id: Id<Chat>, new: Queued) -> Result<ChatInfo> {
    let info = cx.db().tx(move |tx| prompt_in(tx, id, new)).await?;
    told(cx, id);
    Ok(info)
}

/// Something from the program that the agent has to know, e.g. that other work is over. It starts a turn, or waits for the end of the running one, or
/// of an open question. `note` is an id: given twice, it counts once.
pub fn note_in<P: ChatAgent>(tx: &Tx<P>, id: Id<Chat>, note: &str, text: String) -> Result<()> {
    let (is_new, _) = edit_in(tx, id, |c| {
        let n = &mut c.now.0;
        if n.known.iter().any(|k| k == note) {
            return Ok(false);
        }
        n.known.push(note.into());
        n.known.drain(..n.known.len().saturating_sub(KNOWN));
        n.notes.push((note.into(), text));
        if !matches!(n.status, Some(Status::Working | Status::Waiting)) {
            // An earlier stop was for what it did then. But messages that were held back stay so.
            n.hold &= !n.queue.is_empty();
            if !n.hold {
                (n.status, n.about) = (Some(Status::Working), None);
            }
        }
        c.used = now();
        Ok(true)
    })?;
    if is_new { tx.enqueue(run::job::<P>(id)) } else { Ok(()) }
}

/// The first answer counts; later ones get `chat.question_over`. Fields left out are skipped.
pub fn answer_in<P: ChatAgent>(tx: &Tx<P>, id: Id<Chat>, question: String, given: Vec<Answered>) -> Result<()> {
    if given.iter().map(|a| a.own.len() + a.chosen.iter().map(String::len).sum::<usize>()).sum::<usize>() > LONGEST {
        return Err(wrong("The answer is too long."));
    }
    edit_in(tx, id, move |c| {
        let n = &mut c.now.0;
        let card = n.question.take_if(|q| q.question == question).ok_or_else(|| Error::new("chat.question_over", "This question is not open any more."))?;
        n.answer = Some((question, fold::answers(&card, &given)));
        (n.status, n.about) = (Some(Status::Working), None);
        Ok(())
    })?;
    tx.enqueue(run::job::<P>(id))
}
pub async fn answer<P: ChatAgent>(cx: &Cx<P>, id: Id<Chat>, question: String, given: Vec<Answered>) -> Result<()> {
    cx.db().tx(move |tx| answer_in(tx, id, question, given)).await?;
    told(cx, id);
    Ok(())
}

/// `hold`: what waits stays. Otherwise it is sent.
pub fn stop_in<P: ChatAgent>(tx: &Tx<P>, id: Id<Chat>, hold: bool) -> Result<()> {
    let (works, _) = edit_in(tx, id, |c| {
        let n = &mut c.now.0;
        n.hold = hold;
        // Without anything to do, there is nothing to stop.
        n.stop = matches!(n.status, Some(Status::Working | Status::Waiting));
        Ok(n.stop || n.sends())
    })?;
    if works { tx.enqueue(run::job::<P>(id)) } else { Ok(()) }
}
pub async fn stop<P: ChatAgent>(cx: &Cx<P>, id: Id<Chat>) -> Result<()> {
    cx.db().tx(move |tx| stop_in(tx, id, true)).await?;
    told(cx, id);
    Ok(())
}
/// Interrupts the agent and sends what waits.
pub async fn send_now<P: ChatAgent>(cx: &Cx<P>, id: Id<Chat>) -> Result<()> {
    cx.db().tx(move |tx| stop_in(tx, id, false)).await?;
    told(cx, id);
    Ok(())
}
/// Replaces a waiting message, or removes it if there are no parts.
pub async fn change_waiting<P: ChatAgent>(cx: &Cx<P>, id: Id<Chat>, new: Queued) -> Result<()> {
    cx.db().tx(move |tx| change_waiting_in(tx, id, new)).await?;
    told(cx, id);
    Ok(())
}
pub fn change_waiting_in<P: ChatAgent>(tx: &Tx<P>, id: Id<Chat>, new: Queued) -> Result<()> {
    checked(&new, true)?;
    edit_in(tx, id, move |c| match c.now.0.queue.iter().position(|q| q.id == new.id) {
        None => Err(wrong("This message was sent already.")),
        Some(at) if new.parts.is_empty() => Ok(drop(c.now.0.queue.remove(at))),
        Some(at) => Ok(c.now.0.queue[at].parts = new.parts),
    })
    .map(drop)
}
/// The user saw the log up to this number.
pub async fn saw<P: ChatAgent>(cx: &Cx<P>, id: Id<Chat>, n: u64) -> Result<()> {
    change(cx, id, move |c| Ok(c.seen = c.seen.max(i64::try_from(n).unwrap_or(0).min(c.last)))).await
}
/// Also stops the agent.
pub async fn delete_chat<P: ChatAgent>(cx: &Cx<P>, id: Id<Chat>) -> Result<()> {
    use crate::rows::EntryRow;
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
    told(cx, id);
    Ok(())
}

/// These entries as they are saved, e.g. for what a turn has used.
pub async fn entries_of<P: ChatAgent>(cx: &Cx<P>, id: Id<Chat>, first: u64, last: u64) -> Result<Vec<agent_core::Entry>> {
    cx.user()?;
    if cx.db().get::<Rows<P>>(id).await?.is_none() {
        return Err(missing());
    }
    store::between(cx, id, first.saturating_sub(1), last).await
}
/// The log of these entries of the conversation, e.g. of one turn. `first` must be the message with which a turn begins.
pub async fn log_of<P: ChatAgent>(cx: &Cx<P>, id: Id<Chat>, first: u64, last: u64) -> Result<Vec<LogEntry>> {
    cx.user()?;
    if cx.db().get::<Rows<P>>(id).await?.is_none() {
        return Err(missing());
    }
    let mut fold = Fold::before(cx, id, first).await?;
    Ok(store::between(cx, id, first.saturating_sub(1), last).await?.iter().flat_map(|e| fold.add(e)).collect())
}

/// Everything in the log after `after`, then what comes. At most `most` old ones, the newest.
pub async fn open<P: ChatAgent>(cx: Cx<P>, id: Id<Chat>, after: u64, most: Option<u32>, out: Out<OpenPiece>) -> Result<()> {
    follow(cx, id, after, most, false, out).await
}
/// Only the turn that begins with the entry `first`: what is there, and what comes until it is over.
pub async fn open_turn<P: ChatAgent>(cx: Cx<P>, id: Id<Chat>, first: u64, out: Out<OpenPiece>) -> Result<()> {
    if chat_info(&cx, id).await?.is_none() {
        return Err(missing());
    }
    let after = Fold::before(&cx, id, first).await?.last;
    follow(cx, id, after, None, true, out).await
}
async fn follow<P: ChatAgent>(cx: Cx<P>, id: Id<Chat>, after: u64, most: Option<u32>, one: bool, mut out: Out<OpenPiece>) -> Result<()> {
    cx.user()?;
    let there = async || cx.db().get::<Rows<P>>(id).await;
    let Some(row) = there().await? else { return Err(missing()) };
    let room = live::chat(cx.scope().workspace, id);
    // Only read from the turn on in which it begins.
    let start = after.max((row.last as u64).saturating_sub(most.map_or(u64::MAX, u64::from)));
    let first = store::turn_at(&cx, id, start + 1).await?;
    let (mut fold, mut ready) = (Fold::before(&cx, id, first).await?, false);
    'again: loop {
        // First listen, then look: what comes in between is there twice, but not missing.
        let (mut now, mut news) = room.listen();
        loop {
            if there().await?.is_none() {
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
            let end = new.iter().position(|e| one && matches!(e.item, LogItem::End { .. }));
            if let Some(end) = end {
                new.truncate(end + 1);
            }
            for p in new.chunks(PIECE) {
                out.send(OpenPiece::Log { first: p[0].n, entries: p.to_vec() }).await?;
            }
            if end.is_some() {
                return out.send(OpenPiece::Ready).await;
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
