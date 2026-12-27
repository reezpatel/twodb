//! The surfaces as the user sees them.
use crate::{Cx, Membrain, Tx, chat_of, error, missing, niris, press, read_text, tables::*, text_of, wrong};
use membrain_api::*;
use membrain_core::surface::{LARGEST, Update, get};
use std::time::Duration;
use twodb_sdk::{Job, prelude::*};

const MOST: u32 = 200;
const PRESSES: u32 = 20;

pub fn register(r: &mut Registrar<Membrain>) {
    r.method(list);
    r.stream(open);
    r.method(act);
    r.method(present);
}

/// A new revision, or an error and nothing is changed.
pub fn edit(tx: &Tx, id: Id<Surface>, u: Update) -> Result<()> {
    let mut b = tx.get::<BodyRow>(&id)?.ok_or_else(missing)?;
    b.body.0.update(u).map_err(wrong)?;
    let now = tx.now();
    tx.edit(&id, move |r: &mut BodyRow| *r = b)?;
    let s = tx.edit(&id, |s: &mut SurfaceRow| (s.revision, s.changed_at) = (s.revision + 1, now))?;
    tx.tell([s.user_id], News::Surfaces);
    Ok(())
}
pub fn delete(tx: &Tx, id: Id<Surface>) -> Result<()> {
    for p in tx.all(PressRow::query().filter(PressRow::SURFACE_ID.eq(Some(id))))? {
        tx.delete::<PressRow>(&p.id)?;
    }
    tx.delete::<BodyRow>(&id)?;
    tx.delete::<SurfaceRow>(&id)?;
    tx.tell([tx.user()?], News::Surfaces);
    Ok(())
}
fn info(tx: &Tx, s: SurfaceRow) -> Result<SurfaceInfo> {
    Ok(SurfaceInfo { niri: niris::name_of(tx, s.niri_id)?, id: s.id, title: s.title, summary: s.summary, revision: s.revision, pinned: s.pinned, archived: s.archived, created: s.created_at, changed: s.changed_at })
}

async fn list(cx: Cx, q: ListSurfaces) -> Result<SurfacePage> {
    cx.user()?;
    let most = q.most.clamp(1, MOST) as usize;
    let text = q.search.trim().to_lowercase();
    cx.db()
        .tx(move |tx| {
            let all = SurfaceRow::query().filter(SurfaceRow::ARCHIVED.eq(q.archived)).order(SurfaceRow::PINNED.desc()).order(SurfaceRow::CHANGED_AT.desc());
            let all = match q.owner {
                SurfaceOwner::All => all,
                SurfaceOwner::Nora => all.filter(SurfaceRow::NIRI_ID.is_null()),
                SurfaceOwner::Niri { niri } => all.filter(SurfaceRow::NIRI_ID.eq(Some(niri))),
            };
            let all = if text.is_empty() { all.limit(most as u32 + 1) } else { all.limit(5000) };
            let mut found: Vec<_> = tx.all(all)?.into_iter().filter(|s| text.is_empty() || s.title.to_lowercase().contains(&text) || s.summary.to_lowercase().contains(&text)).take(most + 1).collect();
            let more = found.len() > most;
            found.truncate(most);
            Ok(SurfacePage { surfaces: found.into_iter().map(|s| info(tx, s)).collect::<Result<_>>()?, more })
        })
        .await
}
async fn open(cx: Cx, q: OpenSurface, mut out: Out<SurfacePiece>) -> Result<()> {
    let mut news = cx.listen::<News>()?;
    let (id, mut told) = (q.surface, None);
    loop {
        let found = cx
            .db()
            .tx(move |tx| {
                let Some(s) = tx.get::<SurfaceRow>(&id)? else { return Ok(None) };
                let b = tx.get::<BodyRow>(&id)?.ok_or_else(missing)?.body.0;
                let mut presses = tx.all(PressRow::query().filter(PressRow::SURFACE_ID.eq(Some(id))).order(PressRow::AT.desc()).limit(PRESSES))?;
                presses.reverse();
                let presses = presses.into_iter().map(|p| Ok(PressInfo { id: p.id, name: p.name, state: read_text(&p.state)?, error: p.error, agent: p.tool.is_none(), at: p.at })).collect::<Result<_>>()?;
                Ok::<_, Error>(Some(SurfacePiece::Surface { info: info(tx, s)?, components: Json(b.list()), data: Json(b.data), presses }))
            })
            .await?;
        match found {
            // It was deleted while it was open.
            None if told.is_some() => return Ok(()),
            None => return Err(missing()),
            Some(s) if told.as_ref() != Some(&s) => {
                out.send(s.clone()).await?;
                told = Some(s);
            }
            Some(_) => {}
        }
        loop {
            match tokio::time::timeout(Duration::from_secs(20), news.next()).await {
                Err(_) => out.send(SurfacePiece::Still).await?,
                Ok(Heard::Missed | Heard::News(News::Surfaces)) => break,
                Ok(_) => {}
            }
        }
    }
}

/// What the control does is only taken from the saved surface.
async fn act(cx: Cx, q: Act) -> Result<()> {
    let user = cx.user()?;
    if q.context.0.to_string().len() > LARGEST / 4 {
        return Err(wrong("This is too much at once."));
    }
    let chat = cx
        .db()
        .tx(move |tx| {
            if tx.get::<PressRow>(&q.id)?.is_some() {
                return Ok(None);
            }
            let s = tx.get::<SurfaceRow>(&q.surface)?.ok_or_else(missing)?;
            let b = tx.get::<BodyRow>(&q.surface)?.ok_or_else(missing)?.body.0;
            if !b.events().any(|e| e == q.name) {
                return Err(error("membrain.glance.stale", "This surface has changed. Look at it again."));
            }
            let bound = b.actions.iter().find(|a| a.name == q.name);
            let input = bound.map(|a| b.input(a, &q.context.0)).transpose().map_err(wrong)?;
            let spaces = match bound.filter(|a| !a.spaces.is_empty()) {
                Some(a) => a.spaces.iter().map(|s| s.parse().map_err(Error::internal)).collect::<Result<_>>()?,
                None => s.spaces.0.clone(),
            };
            let entered = q.entered.filter(|e| get(&b.data, &e.path) != Some(&e.value.0));
            if entered.as_ref().is_some_and(|e| e.value.0.is_object() || e.value.0.to_string().len() > 4000) {
                return Err(wrong("This value cannot be saved."));
            }
            let row = PressRow {
                id: q.id, user_id: user, message_id: None, button: 0, surface_id: Some(s.id), niri_id: s.niri_id, name: q.name.clone(), tool: bound.map(|a| a.tool.clone()),
                input: Json(input.unwrap_or_else(|| q.context.0.clone())), spaces: Json(spaces), entered: Json(entered.clone()), result: bound.and_then(|a| a.result.clone()), state: text_of(PressState::Working), error: None, started: false,
                told: bound.is_none(), at: tx.now(),
            };
            tx.insert(&row)?;
            tx.tell([user], News::Surfaces);
            if row.tool.is_some() {
                tx.enqueue(RunPress { id: q.id }.once(q.id.to_string()))?;
                return Ok(None);
            }
            if let Some(e) = entered {
                edit(tx, s.id, Update { data: vec![(e.path, e.value.0)], ..Update::default() })?;
            }
            let chat = chat_of(user, s.niri_id);
            if s.niri_id.is_none() {
                crate::messages::nora(tx)?;
            }
            let text = format!("[The user used `{}` on your surface \"{}\" (`{}`). It sent: {}]", q.name, s.title, s.id, q.context.0);
            twodb_agent::note_in(tx, chat, &press::note(q.id), text)?;
            Ok(Some(chat))
        })
        .await?;
    if let Some(chat) = chat {
        twodb_agent::told(&cx, chat);
    }
    Ok(())
}
async fn present(cx: Cx, q: Present) -> Result<()> {
    let s = cx
        .db()
        .edit(q.surface, move |s: &mut SurfaceRow| {
            s.pinned = q.pinned.unwrap_or(s.pinned);
            s.archived = q.archived.unwrap_or(s.archived);
        })
        .await?;
    cx.tell([s.user_id], News::Surfaces);
    Ok(())
}
