//! The job. It is the only one that changes a conversation. The methods only leave in the row what they want, and start it.
use crate::{ChatAgent, Cx, fold::{self, ended}, live::{self, News}, model::{self, Broken, Router}, rows::Now, store::{self, Kept}};
use agent_api::{Chat, PromptPart, RunsAgents, Status};
use agent_core::{Agent, Agents, Ask, Asked, Event, Item, Model, Open, Origin, Part, Question, Settings, SystemClock, Turn};
use async_trait::async_trait;
use std::{sync::Arc, time::Duration};
use tokio::{sync::broadcast, time::{Instant, sleep_until}};
use twodb_sdk::{Error, Id, Job, PluginInfo, Result};

/// A turn that needs more goes on in another job. The job itself has 30.
pub const PART: Duration = Duration::from_secs(20 * 60);
/// Nobody confirms anything, so an agent that goes on for ever has to end somewhere.
const ROUNDS: u32 = 100;
/// They need a program that is always there. A chat only runs while there is something to do.
const WITHOUT: [&str; 9] = ["sleep", "poke", "list_pokes", "cancel_poke", "list_subagents", "spawn_subagent", "wait_subagent", "check_subagent", "stop_subagent"];

/// The job ends at a question, and the answer starts another one.
struct Later;
#[async_trait]
impl Ask for Later {
    async fn ask(&self, _: &str, _: &str, _: &[Question]) -> Asked {
        Asked::Later
    }
}
/// If the job is dropped, the agent stops at its next step.
struct Leash(Agent);
impl Drop for Leash {
    fn drop(&mut self) {
        self.0.leave();
    }
}
pub fn job<P: ChatAgent>(chat: Id<Chat>) -> twodb_sdk::Planned<<P::Contract as RunsAgents>::Run> {
    <P::Contract as RunsAgents>::Run::from(chat).once(chat.to_string())
}
fn told(e: agent_core::Error) -> Error {
    Error::internal(e)
}

pub async fn run<P: ChatAgent>(cx: Cx<P>, chat: Id<Chat>) -> Result<()> {
    let room = live::chat(cx.scope().workspace, chat);
    // An earlier job may have been given up while its agent was still in a step.
    let Ok(work) = room.work.clone().try_lock_owned() else {
        return cx.enqueue(job::<P>(chat).after(Duration::from_secs(1))).await;
    };
    // Of a job that was given up.
    room.void();
    // From here on every wish is heard.
    let mut news = room.listen().1;
    let (settings, model): (Settings, Arc<dyn Model>) = match P::settings(cx.clone(), chat).await {
        Ok(s) => {
            let info = model::info(&cx, &s.model).await;
            (s, Arc::new(Router { cx: cx.clone(), info }))
        }
        Err(e) => {
            tracing::warn!(plugin = <P as PluginInfo>::MANIFEST.id, code = %e.code, detail = e.detail, "the agent of a chat cannot be set up: {}", e.message);
            (Settings::new("none", ""), Arc::new(Broken(e.message.to_string())))
        }
    };
    let size = model.info(&settings.model).await.and_then(|i| i.context);
    let kept = Arc::new(match Kept::open(&cx, chat, room.clone(), size).await {
        Err(e) if e.code == "chat.missing" => return Ok(()),
        k => k?,
    });
    let settings = Settings {
        limits: agent_core::Limits { rounds: settings.limits.rounds.or(Some(ROUNDS)), ..settings.limits },
        without: settings.without.into_iter().chain(WITHOUT.map(String::from)).collect(),
        ..settings
    };
    let tell = {
        let (room, kept) = (room.clone(), kept.clone());
        move |_: &str, e: Event| match e {
            Event::Text(t) => room.live(fold::text_id(kept.next()), false, t),
            Event::Thinking(t) => room.live(fold::thinking_id(kept.next()), true, t),
            Event::Progress { call, text } => room.live(call, false, text),
            Event::Again { .. } => room.void(),
            _ => {}
        }
    };
    if kept.row().await?.is_none() {
        return Ok(());
    }
    let agents = Agents::builder(kept.clone(), model).clock(Arc::new(SystemClock)).events(Arc::new(tell)).ask(Arc::new(Later)).build();
    let agent = agents.open(&chat.to_string(), settings).await.map_err(told)?;
    let leash = Leash(agent.clone());
    let until = Instant::now() + P::part();
    // Not a part of this job: as long as the agent is in a step, nobody else may work on this chat.
    let done = tokio::spawn({
        let agent = agent.clone();
        async move {
            let _keep = work;
            rounds::<P>(&cx, chat, &agent, &kept, &mut news, until).await
        }
    });
    let r = done.await.map_err(Error::internal)?;
    drop(leash);
    r
}

async fn rounds<P: ChatAgent>(cx: &Cx<P>, chat: Id<Chat>, agent: &Agent, kept: &Kept<P>, news: &mut broadcast::Receiver<News>, until: Instant) -> Result<()> {
    loop {
        let Some(row) = kept.row().await? else { return Ok(()) };
        let now = row.now.0;
        let open = agent.open_turn().await.map_err(told)?;
        let turn = if now.stop {
            // Also ends a turn that waits for an answer.
            agent.stop().await.map_err(told)?;
            kept.change(|c| c.now.0.stop = false).await?;
            None
        } else if Instant::now() >= until && open == Open::Interrupted {
            return cx.enqueue(job::<P>(chat)).await;
        } else {
            match open {
                Open::Question { call, questions } => match now.answer.filter(|a| a.0 == call) {
                    Some((call, answers)) => Some(agent.answer(&call, answers).await.map_err(told)?),
                    None => {
                        let card = fold::card(&call, &questions);
                        return kept
                            .change(move |c| {
                                // It may have been answered or stopped just now. Then another job comes.
                                let n = &mut c.now.0;
                                if n.answer.is_none() && !n.stop {
                                    (n.status, n.about, n.question) = (Some(Status::Waiting), Some(card.text.clone()), Some(card));
                                }
                            })
                            .await;
                    }
                },
                Open::Interrupted | Open::Sleep { .. } => agent.resume().await.map_err(told)?,
                Open::Nothing if now.sends() => {
                    let (ids, from, mut parts) = prompt::<P>(cx, &now).await?;
                    parts.extend(P::aside(cx.clone(), chat, ids.clone()).await?.map(|text| Part::Text { text }));
                    *kept.taken.lock().unwrap_or_else(|e| e.into_inner()) = ids;
                    Some(agent.prompt_from(from, parts).await.map_err(told)?)
                }
                Open::Nothing => {
                    let entries = store::recent(cx, chat).await?;
                    let last = entries.iter().rev().find_map(|e| if let Item::End { end } = &e.item { Some(ended(end)) } else { None });
                    let (status, about) = last.unwrap_or((Status::New, None));
                    return kept
                        .change(move |c| {
                            let n = &mut c.now.0;
                            if !n.sends() && !n.stop {
                                (n.status, n.about, n.question, n.answer) = (Some(status), about, None, None);
                            }
                        })
                        .await;
                }
            }
        };
        if let Some(turn) = turn {
            follow(agent, &turn, kept, news, until).await?;
        }
    }
}
/// Until the turn is over or left open. Hears when somebody wants it to stop.
async fn follow<P: ChatAgent>(agent: &Agent, turn: &Turn, kept: &Kept<P>, news: &mut broadcast::Receiver<News>, until: Instant) -> Result<()> {
    let end = turn.end();
    tokio::pin!(end);
    let (mut look, mut left) = (true, false);
    loop {
        if std::mem::take(&mut look) && kept.row().await?.is_none_or(|r| r.now.0.stop) {
            // If the chat was deleted, its last state cannot be saved, and nobody needs it.
            let stopped = agent.stop().await;
            return if kept.row().await?.is_none() { Ok(()) } else { stopped.map_err(told) };
        }
        tokio::select! {
            r = &mut end => {
                return match r {
                    Err(_) if kept.row().await?.is_none() => Ok(()),
                    r => r.map(drop).map_err(told),
                };
            }
            n = news.recv() => look = !matches!(n, Ok(News::Piece(_))),
            _ = sleep_until(until), if !left => {
                left = true;
                agent.leave();
            }
        }
    }
}

/// Everything that waits becomes one message. The first part is what the user wrote, the others are only for the model.
async fn prompt<P: ChatAgent>(cx: &Cx<P>, n: &Now) -> Result<(Vec<String>, Origin, Vec<Part>)> {
    let ids = n.queue.iter().map(|q| q.id.clone()).chain(n.notes.iter().map(|n| n.0.clone())).collect();
    let notes = n.notes.iter().map(|n| n.1.clone());
    if n.queue.is_empty() {
        return Ok((ids, Origin::Parent, vec![Part::Text { text: notes.collect::<Vec<_>>().join("\n\n") }]));
    }
    let saved = P::commands(cx.clone()).await?;
    let (mut texts, mut more) = (vec![], vec![]);
    for q in &n.queue {
        let text = as_text(&q.parts);
        let written = text.trim_start().strip_prefix('/').map(|t| t.split_once(char::is_whitespace).unwrap_or((t, "")));
        if let Some((c, words)) = written.and_then(|(name, words)| Some((saved.iter().find(|c| c.name == name)?, words))) {
            more.push(Part::Text { text: format!("[The saved prompt `/{}`:]\n\n{}", c.name, agent_core::fill(&c.prompt, words.trim())) });
        }
        if q.parts.iter().any(|p| !matches!(p, PromptPart::Text { .. })) {
            more.extend(P::attach(cx.clone(), q.parts.clone()).await?);
        }
        texts.push(text);
    }
    more.extend(notes.map(|text| Part::Text { text }));
    let text = Part::Text { text: texts.join("\n\n") };
    Ok((ids, Origin::Person, std::iter::once(text).chain(more).collect()))
}
pub fn as_text(parts: &[PromptPart]) -> String {
    let one = |p: &PromptPart| match p {
        PromptPart::Text { text } => text.clone(),
        PromptPart::File { path, .. } => format!("@{path}"),
        PromptPart::Diff | PromptPart::Upload { .. } => String::new(),
    };
    parts.iter().map(one).collect()
}
