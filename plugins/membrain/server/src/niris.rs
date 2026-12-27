//! The Niris as the user sees them. Only Nora starts one, see `tools/niris.rs`.
use crate::{Cx, DAY, Membrain, Tx, missing, read_text, same, settings, tables::*, text_of, wrong};
use membrain_api::*;
use twodb_sdk::prelude::*;

const MOST: u32 = 200;

pub fn register(r: &mut Registrar<Membrain>) {
    r.method(list);
    r.method(get);
    r.stream(async |cx: Cx, q: OpenNiri, out: Out<OpenPiece>| {
        let chat = own(&cx, q.niri).await?;
        twodb_agent::open(cx, chat, q.after, q.most, out).await
    });
    r.method(async |cx: Cx, q: Clarify| {
        let chat = own(&cx, q.niri).await?;
        only_text(&q.parts)?;
        twodb_agent::prompt(&cx, chat, Queued { id: q.message, parts: q.parts }).await.map(drop)
    });
    r.method(async |cx: Cx, q: AnswerNiri| twodb_agent::answer(&cx, own(&cx, q.niri).await?, q.question, q.answers).await);
    r.method(async |cx: Cx, q: StopNiri| twodb_agent::stop(&cx, own(&cx, q.niri).await?).await);
    r.method(async |cx: Cx, q: SendNiriNow| twodb_agent::send_now(&cx, own(&cx, q.niri).await?).await);
    r.method(async |cx: Cx, q: ChangeNiriQueue| {
        only_text(&q.parts)?;
        twodb_agent::change_waiting(&cx, own(&cx, q.niri).await?, Queued { id: q.message, parts: q.parts }).await
    });
    r.method(async |cx: Cx, q: NiriSeen| twodb_agent::saw(&cx, own(&cx, q.niri).await?, q.n).await);
}

/// Its conversation, if it is a Niri of this user. The id of Nora's own is refused.
async fn own(cx: &Cx, id: Id<Niri>) -> Result<Id<Chat>> {
    cx.user()?;
    cx.db().get::<NiriRow>(id).await?.map(|n| same(n.id)).ok_or_else(missing)
}
fn only_text(parts: &[PromptPart]) -> Result<()> {
    if parts.iter().all(|p| matches!(p, PromptPart::Text { .. })) { Ok(()) } else { Err(wrong("Only text can be sent to a Niri.")) }
}
pub fn name_of(tx: &Tx, id: Option<Id<Niri>>) -> Result<Option<Reference>> {
    let found = id.map(|id| tx.get::<NiriRow>(&id)).transpose()?.flatten();
    Ok(found.map(|n| Reference { kind: ReferenceKind::Niri, id: n.id.to_string(), name: n.name }))
}
/// Finished, and out of sight. Nothing has to run for it: a message changes `used`.
pub fn is_old(status: &str, used: i64, now: i64) -> bool {
    ![Status::Working, Status::Waiting].map(text_of).iter().any(|s| s == status) && now - used > 14 * DAY
}
fn info(n: NiriRow, now: i64) -> Result<NiriInfo> {
    Ok(NiriInfo {
        archived: is_old(&n.status, n.used_at, now), id: n.id, name: n.name, task: n.task, reply: n.reply, template: n.config.0.template, model: n.config.0.model, status: read_text(&n.status)?, about: n.about,
        result: n.result, created: n.created_at, used: n.used_at, last: n.last as u64, seen: n.seen as u64, queue: n.queue.0, unread: n.unread,
    })
}
async fn list(cx: Cx, q: ListNiris) -> Result<NiriPage> {
    cx.user()?;
    let (now, most) = (cx.now(), q.most.clamp(1, MOST) as usize);
    let text = q.search.trim().to_lowercase();
    let old = now - 14 * DAY;
    cx.db()
        .tx(move |tx| {
            let busy = [Status::Waiting, Status::Working].map(text_of);
            let all = NiriRow::query().order(NiriRow::USED_AT.desc()).limit(5000);
            let all = match q.show {
                NiriShow::Current => all.filter(NiriRow::USED_AT.ge(old).or(NiriRow::STATUS.is_in(busy.clone()))),
                NiriShow::Archived => all.filter(NiriRow::USED_AT.lt(old)),
            };
            let mut found = tx.all(all)?;
            found.retain(|n| is_old(&n.status, n.used_at, now) == (q.show == NiriShow::Archived) && (text.is_empty() || n.name.to_lowercase().contains(&text) || n.task.to_lowercase().contains(&text)));
            // Stable, so the last used stay first within each.
            found.sort_by_key(|n| busy.iter().position(|b| *b == n.status).unwrap_or(busy.len()));
            let more = found.len() > most;
            found.truncate(most);
            Ok(NiriPage { niris: found.into_iter().map(|n| info(n, now)).collect::<Result<_>>()?, more })
        })
        .await
}
async fn get(cx: Cx, q: GetNiri) -> Result<NiriDetails> {
    cx.user()?;
    let machines = settings::machines(&cx).await?;
    let now = cx.now();
    cx.db()
        .tx(move |tx| {
            let n = tx.get::<NiriRow>(&q.niri)?.ok_or_else(missing)?;
            let spaces = tx.spaces()?.into_iter().filter(|s| n.spaces.0.contains(&s.0)).map(|s| s.1).collect();
            let surfaces = tx.all(SurfaceRow::query().filter(SurfaceRow::NIRI_ID.eq(Some(n.id))).order(SurfaceRow::CHANGED_AT.desc()).limit(50))?;
            let surfaces = surfaces.into_iter().map(|s| Reference { kind: ReferenceKind::Surface, id: s.id.to_string(), name: s.title }).collect();
            let c = n.config.0.clone();
            let machine = c.machine.filter(|_| c.commands).map(|m| machines.into_iter().find(|x| x.id == m).map_or("A machine that is gone".into(), |m| m.name));
            Ok(NiriDetails { spaces, tools: c.tools, machine, folder: c.folder, instructions: c.instructions, surfaces, input: n.input as u64, output: n.output as u64, info: info(n, now)? })
        })
        .await
}
