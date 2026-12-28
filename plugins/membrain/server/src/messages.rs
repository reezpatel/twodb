//! The chat with Nora as the user sees it. What she does for it is in her conversation, see `steps`.
use crate::{Cx, Membrain, Tx, error, missing, niris, nora_chat, press, read_text, settings, tables::*, text_of, words::{self, Names}, wrong};
use agent_core::{Entry, Item};
use membrain_api::*;
use membrain_core::words::{is_zone, plain};
use std::time::Duration;
use twodb_sdk::prelude::*;

/// If more has changed while the app was away, it reads anew.
const MOST_NEWS: u32 = 300;
const MOST: u32 = 200;
const LARGEST_IMAGE: u64 = 20 << 20;

pub fn register(r: &mut Registrar<Membrain>) {
    r.method(start);
    r.method(words::find);
    r.stream(open);
    r.method(older);
    r.method(prompt);
    r.method(answer);
    r.method(press::press);
    r.method(async |cx: Cx, _: Stop| {
        let user = cx.user()?;
        cx.db().tx(|tx| nora(tx).map(drop)).await?;
        twodb_agent::stop(&cx, nora_chat(user)).await
    });
    r.method(async |cx: Cx, _: SendNow| {
        let user = cx.user()?;
        cx.db().tx(|tx| nora(tx).map(drop)).await?;
        twodb_agent::send_now(&cx, nora_chat(user)).await
    });
    r.method(change);
    r.method(seen);
    r.stream(steps);
    r.method(turn);
    r.method(add_image);
    r.method(image_arrived);
    r.method(image_link);
}

/// The row of this user, and her conversation.
pub fn nora(tx: &Tx) -> Result<NoraRow> {
    let user = tx.user()?;
    let id = Id::derived("membrain.nora", &user.to_string());
    if let Some(n) = tx.get::<NoraRow>(&id)? {
        return Ok(n);
    }
    let n = NoraRow {
        id, user_id: user, spaces: Json(vec![]), status: text_of(Status::New), about: None, number: 0, changes: 0, seen: 0, turn_entry: 0, after_id: None, sent: false, beside: String::new(), question_id: None,
    };
    tx.insert(&n)?;
    twodb_agent::create_chat_in(tx, nora_chat(user), "Nora")?;
    Ok(n)
}
pub fn put(tx: &Tx, n: NoraRow) -> Result<()> {
    tx.tell([n.user_id], News::Nora);
    tx.edit(&n.id.clone(), move |r: &mut NoraRow| *r = n).map(drop)
}
/// The caller still has to `put` the row of Nora.
pub fn edit(tx: &Tx, n: &mut NoraRow, id: Id<Message>, f: impl FnOnce(&mut MessageRow)) -> Result<()> {
    if tx.get::<MessageRow>(&id)?.is_some() {
        n.changes += 1;
        let changed = n.changes;
        tx.edit(&id, |m| {
            f(m);
            m.changed = changed;
        })?;
    }
    Ok(())
}
fn new(n: &mut NoraRow, now: i64) -> MessageRow {
    (n.number, n.changes) = (n.number + 1, n.changes + 1);
    MessageRow {
        id: Id::new(), user_id: n.user_id, number: n.number, changed: n.changes, at: now, nora: false, text: String::new(), state: text_of(MessageState::Waiting), images: Json(vec![]), buttons: Json(vec![]),
        question: Json(None), answers: Json(None), quote_id: None, after_id: None, entry: 0,
    }
}
/// A message of Nora. The caller still has to `put` her row.
pub fn say(tx: &Tx, n: &mut NoraRow, text: String, f: impl FnOnce(&mut MessageRow)) -> Result<Id<Message>> {
    // Only the first message after a result is about it for sure.
    let after_id = n.after_id.take();
    let mut m = MessageRow { nora: true, text, state: text_of(MessageState::Taken), entry: n.turn_entry, after_id, ..new(n, tx.now()) };
    f(&mut m);
    tx.insert(&m)?;
    Ok(m.id)
}

/// What a user says, by hand or with a button. Sent twice, it counts once.
pub fn prompt_in(tx: &Tx, spaces: Vec<SpaceId>, q: Prompt) -> Result<()> {
    if tx.get::<MessageRow>(&q.id)?.is_some() {
        return Ok(());
    }
    let mut n = nora(tx)?;
    n.spaces = Json(spaces);
    for i in &q.images {
        tx.get::<ImageRow>(i)?.filter(|i| i.arrived).ok_or_else(|| wrong("An image has not arrived yet."))?;
    }
    let quote_id = q.quote.map(|id| tx.get::<MessageRow>(&id)).transpose()?.flatten().map(|m| m.id);
    let m = MessageRow { id: q.id, text: q.text.trim().into(), images: Json(q.images), quote_id, ..new(&mut n, tx.now()) };
    // Whoever writes has read what is above.
    n.seen = n.number;
    tx.insert(&m)?;
    let waits = Queued { id: m.id.to_string(), parts: parts(&m, &m.text) };
    let user = n.user_id;
    put(tx, n)?;
    twodb_agent::prompt_in(tx, nora_chat(user), waits).map(drop)
}
fn parts(m: &MessageRow, text: &str) -> Vec<PromptPart> {
    let images = m.images.0.iter().map(|i| PromptPart::Upload { id: i.to_string(), name: "image".into(), kind: String::new() });
    std::iter::once(PromptPart::Text { text: text.into() }).chain(images).collect()
}
async fn prompt(cx: Cx, q: Prompt) -> Result<()> {
    let (user, spaces) = (cx.user()?, cx.scope().spaces.clone());
    cx.db().tx(move |tx| prompt_in(tx, spaces, q)).await?;
    twodb_agent::told(&cx, nora_chat(user));
    Ok(())
}
async fn answer(cx: Cx, q: Answer) -> Result<()> {
    let user = cx.user()?;
    cx.db()
        .tx(move |tx| {
            let mut n = nora(tx)?;
            let m = tx.get::<MessageRow>(&q.message)?.ok_or_else(missing)?;
            let Some(card) = m.question.0.filter(|_| n.question_id == Some(m.id)) else { return Err(error("membrain.question_over", "This question is not open any more.")) };
            let given = q.answers.clone();
            edit(tx, &mut n, m.id, |m| m.answers = Json(Some(given)))?;
            put(tx, n)?;
            twodb_agent::answer_in(tx, nora_chat(tx.user()?), card.question, q.answers)
        })
        .await?;
    twodb_agent::told(&cx, nora_chat(user));
    Ok(())
}
async fn change(cx: Cx, q: ChangeMessage) -> Result<()> {
    let user = cx.user()?;
    cx.db()
        .tx(move |tx| {
            let mut n = nora(tx)?;
            let m = tx.get::<MessageRow>(&q.id)?.filter(|m| !m.nora).ok_or_else(missing)?;
            if m.state != text_of(MessageState::Waiting) {
                return Err(wrong("Nora has this message already."));
            }
            let text = q.text.map(|t| t.trim().to_owned()).filter(|t| !t.is_empty() || !m.images.0.is_empty());
            let left = text.as_ref().map_or(vec![], |t| parts(&m, t));
            edit(tx, &mut n, m.id, |m| match text {
                Some(t) => m.text = t,
                None => m.state = text_of(MessageState::Removed),
            })?;
            put(tx, n)?;
            twodb_agent::change_waiting_in(tx, nora_chat(tx.user()?), Queued { id: m.id.to_string(), parts: left })
        })
        .await?;
    twodb_agent::told(&cx, nora_chat(user));
    Ok(())
}
async fn seen(cx: Cx, q: Seen) -> Result<()> {
    cx.db()
        .tx(move |tx| {
            let mut n = nora(tx)?;
            let seen = q.number.min(n.number);
            if seen > n.seen {
                n.seen = seen;
                put(tx, n)?;
            }
            Ok(())
        })
        .await
}

pub fn quoted(m: &MessageRow, names: &Names, most: usize) -> String {
    let text = plain(&m.text, |id| names.get(id).map(|r| r.name.clone()), most);
    match &m.question.0 {
        Some(q) if text.is_empty() => q.text.clone(),
        _ if text.is_empty() => "Image".into(),
        _ => text,
    }
}
fn infos(tx: &Tx, rows: Vec<MessageRow>) -> Result<Vec<MessageInfo>> {
    let quotes = rows.iter().filter_map(|m| m.quote_id).map(|id| tx.get::<MessageRow>(&id)).collect::<Result<Vec<_>>>()?;
    let quotes: Vec<_> = quotes.into_iter().flatten().collect();
    let names = words::names(tx, rows.iter().chain(&quotes).map(|m| &*m.text))?;
    rows.into_iter()
        .map(|m| {
            let mut own: Vec<Reference> = membrain_core::words::mentions(&m.text).into_iter().filter_map(|id| names.get(id).cloned()).collect();
            own.dedup();
            let quote = m.quote_id.and_then(|id| quotes.iter().find(|q| q.id == id)).map(|q| Quote { id: q.id, nora: q.nora, text: quoted(q, &names, 200) });
            let images = m.images.0.iter().map(|id| Ok(tx.get::<ImageRow>(id)?.map(|i| ImageInfo { id: i.id, name: i.name }))).collect::<Result<Vec<_>>>()?;
            Ok(MessageInfo {
                id: m.id, number: m.number, at: m.at, nora: m.nora, names: own, state: read_text(&m.state)?, images: images.into_iter().flatten().collect(), buttons: m.buttons.0.into_iter().map(|b| b.info).collect(),
                question: m.question.0, answers: m.answers.0, quote, after: niris::name_of(tx, m.after_id)?, steps: m.entry > 0, text: m.text,
            })
        })
        .collect()
}
fn page(tx: &Tx, before: i64, most: u32) -> Result<OlderPage> {
    let most = most.clamp(1, MOST);
    let mut rows = tx.all(MessageRow::query().filter(MessageRow::NUMBER.lt(before)).order(MessageRow::NUMBER.desc()).limit(most + 1))?;
    let older = rows.len() > most as usize;
    rows.truncate(most as usize);
    rows.reverse();
    Ok(OlderPage { messages: infos(tx, rows)?, older })
}
async fn older(cx: Cx, q: OlderMessages) -> Result<OlderPage> {
    cx.user()?;
    cx.db().tx(move |tx| page(tx, q.before, q.most)).await
}
async fn open(cx: Cx, q: OpenNora, mut out: Out<NoraPiece>) -> Result<()> {
    let mut news = cx.listen::<News>()?;
    let (mut at, mut told) = (q.after, None);
    loop {
        let (messages, now, about, older) = cx
            .db()
            .tx(move |tx| {
                let n = nora(tx)?;
                let later = MessageRow::query().filter(MessageRow::CHANGED.gt(at)).order(MessageRow::CHANGED.asc()).limit(MOST_NEWS + 1);
                let rows = if at > 0 { tx.all(later)? } else { vec![] };
                // An unknown number is from another time of the database, e.g. before a backup was brought back.
                let again = at > n.changes || rows.len() > MOST_NEWS as usize;
                let page = if at == 0 || again { page(tx, i64::MAX, q.most)? } else { OlderPage { messages: infos(tx, rows)?, older: false } };
                Ok::<_, Error>(((page.messages, n.changes, again), read_text::<Status>(&n.status)?, n.about, page.older))
            })
            .await?;
        let (messages, last, again) = messages;
        if again {
            out.send(NoraPiece::Again).await?;
        }
        let first = at == 0 || again;
        if !messages.is_empty() || first {
            out.send(NoraPiece::Messages { messages, at: last }).await?;
        }
        at = last.max(1);
        // `older` is only known when the newest ones were read.
        if first || told.as_ref() != Some(&(now, about.clone())) {
            out.send(NoraPiece::Now { status: now, about: about.clone(), older }).await?;
            told = Some((now, about));
        }
        loop {
            match tokio::time::timeout(Duration::from_secs(20), news.next()).await {
                Err(_) => out.send(NoraPiece::Still).await?,
                Ok(Heard::Missed | Heard::News(News::Nora)) => break,
                Ok(_) => {}
            }
        }
    }
}

async fn entry(cx: &Cx, message: Option<Id<Message>>) -> Result<u64> {
    let found = cx
        .db()
        .tx(move |tx| match message {
            Some(id) => Ok::<_, Error>(tx.get::<MessageRow>(&id)?.map(|m| m.entry)),
            None => Ok(Some(nora(tx)?.turn_entry)),
        })
        .await?;
    found.filter(|e| *e > 0).map(|e| e as u64).ok_or_else(missing)
}
async fn steps(cx: Cx, q: OpenSteps, out: Out<OpenPiece>) -> Result<()> {
    let (user, first) = (cx.user()?, entry(&cx, q.message).await?);
    twodb_agent::open_turn(cx, nora_chat(user), first, out).await
}
async fn turn(cx: Cx, q: GetTurn) -> Result<TurnInfo> {
    let (user, first) = (cx.user()?, entry(&cx, q.message).await?);
    let all = twodb_agent::entries_of(&cx, nora_chat(user), first, first + 5000).await?;
    let mut t = TurnInfo { model: String::new(), began: all.first().map_or(0, |e| e.at), ended: None, rounds: 0, calls: 0, input: 0, cached: 0, output: 0 };
    for Entry { at, item, .. } in all {
        match item {
            Item::Reply(r) => {
                t.rounds += 1;
                t.calls += r.calls.len() as u32;
                let u = r.usage;
                (t.input, t.cached, t.output) = (t.input + u.input.unwrap_or(0), t.cached + u.cached.unwrap_or(0), t.output + u.output.unwrap_or(0));
                t.model = r.model;
            }
            Item::End { .. } => {
                t.ended = Some(at);
                break;
            }
            _ => {}
        }
    }
    Ok(t)
}

async fn add_image(cx: Cx, q: AddImage) -> Result<UploadLink> {
    if !["image/png", "image/jpeg", "image/webp", "image/gif"].contains(&&*q.kind) {
        return Err(wrong("Only PNG, JPEG, WebP and GIF images can be sent."));
    }
    if q.size == 0 || q.size > LARGEST_IMAGE {
        return Err(wrong("An image can have at most 20 MB."));
    }
    let user = cx.user()?;
    let row = cx
        .db()
        .tx(move |tx| {
            if let Some(r) = tx.get::<ImageRow>(&q.id)? {
                return Ok::<_, Error>(r);
            }
            let r = ImageRow { id: q.id, user_id: user, name: membrain_core::words::line(&q.name, 100), file: FileId::new(), arrived: false };
            tx.insert(&r)?;
            Ok(r)
        })
        .await?;
    cx.files().upload_link(&row, row.file, q.size, &q.kind).await
}
async fn image_arrived(cx: Cx, q: ImageArrived) -> Result<()> {
    let row = cx.db().get::<ImageRow>(q.id).await?.ok_or_else(missing)?;
    if !row.arrived {
        cx.files().finish(&row, row.file).await?;
        cx.db().edit(row.id, |r: &mut ImageRow| r.arrived = true).await?;
    }
    Ok(())
}
/// Never the file itself, but a picture that the server has made of it.
async fn image_link(cx: Cx, q: ImageLink) -> Result<String> {
    let row = cx.db().get::<ImageRow>(q.id).await?.filter(|r| r.arrived).ok_or_else(missing)?;
    cx.files().image_link(&row, row.file, if q.small { ImageSize::Small } else { ImageSize::Large }).await
}

async fn start(cx: Cx, q: Start) -> Result<Overview> {
    cx.user()?;
    settings::move_skills(&cx).await?;
    let has_model = settings::model(&cx, "").await?.is_some();
    let zone = Some(q.zone).filter(|z| is_zone(z));
    let mut all = cx
        .db()
        .tx(move |tx| {
            let n = nora(tx)?;
            settings::begin(tx, zone)?;
            let unread = tx.count(MessageRow::query().filter(MessageRow::NUMBER.gt(n.seen)).filter(MessageRow::NORA.eq(true)))?;
            let niris = |s: Status| Ok::<_, Error>(tx.count(NiriRow::query().filter(NiriRow::STATUS.eq(text_of(s))))? as u32);
            let done = NiriRow::query().filter(NiriRow::UNREAD.eq(true)).filter(NiriRow::STATUS.is_in([Status::Done, Status::Failed, Status::Stopped].map(text_of)));
            Ok::<_, Error>(Overview {
                has_model, nora: read_text(&n.status)?, nora_unread: unread as u32, niris_waiting: niris(Status::Waiting)?, niris_working: niris(Status::Working)?, niris_unread: tx.count(done)? as u32,
                surfaces: tx.count(SurfaceRow::query().filter(SurfaceRow::ARCHIVED.eq(false)))? as u32,
            })
        })
        .await?;
    // It may have a name of a model that is gone; then the turn says so.
    all.has_model |= cx.db().tx(|tx| Ok::<_, Error>(!settings::preference(tx)?.model.is_empty())).await?;
    Ok(all)
}
