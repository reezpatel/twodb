//! What follows from a step of an agent: messages in the chat, the state of a Niri, its result for Nora, tokens, notices. In the same transaction as the
//! step itself, so nothing of it can be missing or there twice.
use crate::{Tx, messages, nora_chat, press, same, settings, tables::*, text_of, words};
use agent_core::{Call, End, Item};
use membrain_api::*;
use membrain_core::words::{plain, short, time};
use serde_json::Value;
use twodb_agent::Changed;
use twodb_sdk::prelude::*;

/// Of a result that Nora gets.
const LONGEST: usize = 20_000;
/// A last text that means: everything was said already.
pub const NOTHING: &str = "(done)";

pub fn changed(tx: &Tx, c: &Changed) -> Result<()> {
    if c.chat == nora_chat(c.user) { nora(tx, c) } else { niri(tx, c) }
}

fn nora(tx: &Tx, c: &Changed) -> Result<()> {
    let mut n = messages::nora(tx)?;
    if !matches!(c.status, Status::Working) {
        n.about = None;
    }
    for e in c.entries {
        match &e.item {
            Item::User { .. } => {
                (n.turn_entry, n.after_id, n.sent, n.about) = (e.n as i64, None, false, Some("Thinks".into()));
                for id in c.taken {
                    if let Some(rest) = id.strip_prefix("niri/") {
                        n.after_id = rest.split('/').next().and_then(|i| i.parse().ok());
                    } else if let Some(m) = id.parse().ok().map(|id| tx.get::<MessageRow>(&id)).transpose()?.flatten() {
                        messages::edit(tx, &mut n, m.id, |m| m.state = text_of(MessageState::Taken))?;
                    }
                    taken_press(tx, id)?;
                }
            }
            Item::Reply(r) => {
                tokens(tx, true, r)?;
                n.about = r.calls.last().map(doing);
                n.beside = if r.calls.iter().any(|c| c.name == "ask_user") { r.text.trim().into() } else { String::new() };
                let text = r.text.trim();
                if r.calls.is_empty() && !text.is_empty() && !(n.sent && text == NOTHING) {
                    messages::say(tx, &mut n, text.into(), |_| {})?;
                    notify(tx, c.user, |p| p.notify_done, "Nora", text, "/")?;
                }
            }
            // The model had nothing to add to what it has sent.
            Item::End { end: End::Failed { code, .. } } if code == "model.empty" && n.sent => {}
            Item::End { end: End::Failed { message, .. } } => {
                messages::say(tx, &mut n, message.clone(), |m| m.state = text_of(MessageState::Failed))?;
                notify(tx, c.user, |p| p.notify_failed, "Nora could not go on", message, "/")?;
            }
            _ => {}
        }
    }
    let card = c.question.map(|q| (Id::derived("membrain.question", &format!("{}/{}/{}", c.chat, c.last, q.question)), q));
    if let Some(old) = n.question_id.filter(|o| card.as_ref().is_none_or(|q| q.0 != *o)) {
        // The real answers are filled in by whoever has them.
        messages::edit(tx, &mut n, old, |m| {
            m.answers.0.get_or_insert_default();
        })?;
        n.question_id = None;
    }
    if let (Some((id, q)), None) = (card, n.question_id) {
        let text = std::mem::take(&mut n.beside);
        messages::say(tx, &mut n, text, |m| (m.id, m.question.0) = (id, Some(q.clone())))?;
        n.question_id = Some(id);
        notify(tx, c.user, |p| p.notify_waiting, "Nora asks", &q.text, "/")?;
    }
    n.status = text_of(c.status);
    messages::put(tx, n)
}

fn niri(tx: &Tx, c: &Changed) -> Result<()> {
    let id: Id<Niri> = same(c.chat);
    let Some(mut n) = tx.get::<NiriRow>(&id)? else { return Ok(()) };
    let asked = n.status == text_of(Status::Waiting);
    let mut over = None;
    for e in c.entries {
        n.entry = e.n as i64;
        match &e.item {
            Item::User { .. } => {
                (n.about, n.result) = (Some("Thinks".into()), None);
                c.taken.iter().try_for_each(|id| taken_press(tx, id))?;
            }
            Item::Reply(r) => {
                tokens(tx, false, r)?;
                n.input += r.usage.input.unwrap_or(0) as i64;
                n.output += r.usage.output.unwrap_or(0) as i64;
                n.about = r.calls.last().map(doing);
                if !r.text.trim().is_empty() {
                    n.result = Some(r.text.trim().into());
                }
            }
            // Otherwise another message waits, and only what comes of that counts.
            Item::End { end } if !c.goes_on => over = Some(end.clone()),
            _ => {}
        }
    }
    let page = format!("/niris/{id}");
    if c.status != Status::Working {
        n.about = c.about.map(Into::into);
    }
    if c.status == Status::Waiting && !asked {
        let text = c.question.map_or("", |q| &q.text);
        notify(tx, c.user, |p| p.notify_waiting, &format!("{} asks", n.name), text, &page)?;
    }
    if let Some(end) = over {
        n.done += 1;
        n.unread = true;
        let quiet = std::mem::take(&mut n.quiet);
        let result = n.result.clone().unwrap_or_else(|| "It wrote nothing.".into());
        let (how, text) = match &end {
            End::Done => ("has finished. Its result", result),
            End::Failed { message, .. } => ("has failed", message.clone()),
            End::Stopped => ("was stopped by the user. Its last words", result),
        };
        if n.reply && !quiet {
            let text = format!("[The Niri \"{}\" ({id}) {how}:]\n\n{}", n.name, short(&text, LONGEST));
            twodb_agent::note_in(tx, nora_chat(c.user), &format!("niri/{id}/{}", n.done), text)?;
        } else {
            match end {
                End::Done => notify(tx, c.user, |p| p.notify_done, &format!("{} is done", n.name), &text, &page)?,
                End::Failed { .. } => notify(tx, c.user, |p| p.notify_failed, &format!("{} has failed", n.name), &text, &page)?,
                End::Stopped => {}
            }
        }
    }
    (n.status, n.last, n.seen, n.used_at) = (text_of(c.status), c.last as i64, c.info.seen as i64, c.info.used);
    (n.queue, n.question) = (Json(c.queue.to_vec()), Json(c.question.cloned()));
    n.unread &= n.seen < n.last;
    let user = n.user_id;
    tx.edit(&id, move |r: &mut NiriRow| *r = n)?;
    tx.tell([user], News::Niris);
    Ok(())
}
/// The agent has begun with what was pressed.
fn taken_press(tx: &Tx, note: &str) -> Result<()> {
    match note.strip_prefix("press/").and_then(|id| id.parse().ok()) {
        Some(id) => press::finish(tx, id, PressState::Done, None),
        None => Ok(()),
    }
}

/// For "typing…" and the list of Niris.
fn doing(c: &Call) -> String {
    let input: Value = serde_json::from_str(&c.input).unwrap_or_default();
    match &*c.name {
        "call_tool" => {
            let plugin = input["name"].as_str().and_then(|n| n.split('.').next()).unwrap_or_default();
            let mut letters = plugin.chars();
            letters.next().map_or("Works".into(), |l| format!("Works in {}{}", l.to_uppercase(), letters.as_str()))
        }
        "search_tools" | "get_tool_info" => "Looks for tools".into(),
        "run_command" => "Runs a command".into(),
        "spawn_niri" => "Starts a Niri".into(),
        "create_surface" | "update_surface" => "Makes a surface".into(),
        "send_message" => "Writes".into(),
        name if name.starts_with("mcp__") => format!("Works with {}", name.split("__").nth(1).unwrap_or_default()),
        "read_skill" => "Reads a skill".into(),
        _ => "Works".into(),
    }
}

fn tokens(tx: &Tx, nora: bool, r: &agent_core::Reply) -> Result<()> {
    let user = tx.user()?;
    let day = time(tx.now(), &settings::preference(tx)?.zone, "%Y-%m-%d");
    let id = Id::derived("membrain.tokens", &format!("{user}/{day}/{nora}/{}", r.model));
    if tx.get::<TokensRow>(&id)?.is_none() {
        tx.insert(&TokensRow { id, user_id: user, day, model: r.model.clone(), nora, requests: 0, input: 0, cached: 0, output: 0 })?;
    }
    let u = r.usage;
    let count = |n: Option<u64>| n.unwrap_or(0) as i64;
    tx.edit(&id, move |t: &mut TokensRow| {
        t.requests += 1;
        (t.input, t.cached, t.output) = (t.input + count(u.input), t.cached + count(u.cached), t.output + count(u.output));
    })
    .map(drop)
}

pub fn notify(tx: &Tx, user: UserId, wanted: fn(&Preference) -> bool, title: &str, text: &str, page: &str) -> Result<()> {
    if !wanted(&settings::preference(tx)?) {
        return Ok(());
    }
    let names = words::names(tx, [text])?;
    let body = plain(text, |id| names.get(id).map(|r| r.name.clone()), 200);
    // The app has a moment to connect again, e.g. after a change of the network.
    let job = Notify { user, title: short(title, 100), body, page: page.into() };
    tx.enqueue(twodb_sdk::Job::after(job, Duration::from_secs(2)))
}
