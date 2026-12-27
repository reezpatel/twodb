//! Buttons of messages and controls of surfaces that call a plugin, without a model. Each press does it once.
use crate::{Cx, Membrain, Tx, agent, glance, messages, missing, nora_chat, tables::*, text_of, tools::plugins};
use membrain_api::*;
use membrain_core::surface::Update;
use twodb_sdk::{Job, prelude::*};

pub fn register(r: &mut Registrar<Membrain>) {
    r.job(run);
}
pub fn note(id: Id<Pressed>) -> String {
    format!("press/{id}")
}

pub async fn press(cx: Cx, q: Press) -> Result<()> {
    let user = cx.user()?;
    let spaces = cx.scope().spaces.clone();
    let says = cx
        .db()
        .tx(move |tx| {
            if tx.get::<PressRow>(&q.id)?.is_some() {
                return Ok(false);
            }
            let m = tx.get::<MessageRow>(&q.message)?.ok_or_else(missing)?;
            let at = q.button as usize;
            let b = m.buttons.0.get(at).ok_or_else(missing)?.clone();
            // It works once, on all devices together.
            if !matches!(b.info.state, PressState::Ready | PressState::Failed) {
                return Ok(false);
            }
            let to = match &b.info.does {
                Does::Reply { text } => {
                    let prompt = Prompt { id: Id::derived("membrain.reply", &q.id.to_string()), text: text.clone(), images: vec![], quote: Some(m.id) };
                    messages::prompt_in(tx, spaces, prompt)?;
                    PressState::Done
                }
                Does::Call { tool, input } => {
                    let row = PressRow {
                        id: q.id, user_id: user, message_id: Some(m.id), button: q.button, surface_id: None, niri_id: None, name: b.info.text.clone(), tool: Some(tool.clone()), input: input.clone(), spaces: Json(b.spaces.clone()),
                        entered: Json(None),
                        result: None, state: text_of(PressState::Working), error: None, started: false, told: false, at: tx.now(),
                    };
                    tx.insert(&row)?;
                    tx.enqueue(RunPress { id: q.id }.once(q.id.to_string()))?;
                    PressState::Working
                }
                // Only the app can open something.
                _ => return Ok(false),
            };
            let mut n = messages::nora(tx)?;
            messages::edit(tx, &mut n, m.id, |m| (m.buttons.0[at].info.state, m.buttons.0[at].info.error) = (to, None))?;
            messages::put(tx, n)?;
            Ok::<_, Error>(to == PressState::Done)
        })
        .await?;
    if says {
        twodb_agent::told(&cx, nora_chat(user));
    }
    Ok(())
}

pub fn finish(tx: &Tx, id: Id<Pressed>, state: PressState, why: Option<String>) -> Result<()> {
    let Some(p) = tx.get::<PressRow>(&id)?.filter(|p| p.state == text_of(PressState::Working)) else { return Ok(()) };
    let error = why.clone();
    tx.edit(&id, move |p: &mut PressRow| (p.state, p.error) = (text_of(state), error))?;
    if let Some(m) = p.message_id {
        let mut n = messages::nora(tx)?;
        messages::edit(tx, &mut n, m, |m| {
            if let Some(b) = m.buttons.0.get_mut(p.button as usize) {
                (b.info.state, b.info.error) = (state, why);
            }
        })?;
        messages::put(tx, n)?;
    }
    if p.surface_id.is_some() {
        tx.tell([p.user_id], News::Surfaces);
    }
    Ok(())
}

async fn run(cx: Cx, q: RunPress) -> Result<()> {
    let id = q.id;
    let Some(p) = cx.db().get::<PressRow>(id).await?.filter(|p| p.state == text_of(PressState::Working)) else { return Ok(()) };
    let Some(tool) = p.tool.clone() else { return Ok(()) };
    let db = cx.db();
    let end = async |state, why| db.tx(move |tx| finish(tx, id, state, why)).await;
    // With what the owner of the control may do at this moment.
    let who = match agent::who(&cx, p.niri_id, Some(p.spaces.0.clone())).await {
        Ok((who, _)) => who,
        Err(e) => return end(PressState::Failed, Some(e.message.into())).await,
    };
    let method = match plugins::find(&who, &tool) {
        Ok(m) => m,
        Err(_) => return end(PressState::Failed, Some("This is not possible any more.".into())).await,
    };
    if p.started && !method.reads {
        return end(PressState::Unknown, Some("The server was stopped meanwhile. Look whether it was done.".into())).await;
    }
    cx.db().edit(id, |p: &mut PressRow| p.started = true).await?;
    let done = plugins::call(&who, &tool, p.input.0, &[]).await;
    cx.db()
        .tx(move |tx| match done {
            Ok(v) => {
                let entered = p.entered.0.map(|e| (e.path, e.value.0));
                let data: Vec<_> = entered.into_iter().chain(p.result.map(|path| (path, v))).collect();
                let why = match p.surface_id {
                    // It was done, whether its result can be shown or not.
                    Some(s) if !data.is_empty() => glance::edit(tx, s, Update { data, ..Update::default() }).err(),
                    _ => None,
                };
                finish(tx, id, PressState::Done, why.map(|e| format!("It was done, but the result cannot be shown: {}", e.message)))
            }
            Err(e) => finish(tx, id, PressState::Failed, Some(e.message.into())),
        })
        .await
}
