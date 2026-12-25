//! Prompts, and the commands that this crate runs itself.
use crate::acp::{Inner, Opened, error, model_of, title, wrong};
use crate::line::{Line, Reply, lock};
use crate::{input, show, tell};
use agent_client_protocol::Error;
use agent_client_protocol::RequestCancellation;
use agent_client_protocol::v1::schema::ContentBlock;
use agent_core::{End, Item, Message, Open, Part, Poke, When, context};
use serde_json::json;
use std::sync::{Arc, atomic::Ordering::SeqCst};

/// Name, what it does, and what to write after it.
pub const OWN: [(&str, &str, Option<&str>); 3] = [
    ("compact", "Shortens the conversation: a summary takes the place of its older part", None),
    ("context", "Shows what fills the context of the model", None),
    ("poke", "Gives the agent a prompt later. Alone, it lists those that are to come", Some("10m Look at the build")),
];
pub fn is_own(name: &str) -> bool {
    OWN.iter().any(|(n, ..)| *n == name)
}

impl Inner {
    /// `stops`: how often it was cancelled when the prompt came. `reply` is called once, after everything that belongs to the turn.
    pub async fn prompt(
        &self, line: &Arc<Line>, o: &Arc<Opened>, blocks: Vec<ContentBlock>, stops: u64, cancelled: RequestCancellation, reply: Reply,
    ) {
        let id = o.agent.id();
        let mut parts = match input::parts(blocks) {
            Ok(p) => p,
            Err(why) => return line.after(move |_| reply(Err(agent_core::Error::new("prompt.content", why)))),
        };
        let name = title(&parts);
        if let Some((command, words)) = input::command(&parts) {
            if is_own(command) {
                let (command, words) = (command.to_owned(), words.to_owned());
                let end = self.own(line, o, &command, &words, stops).await;
                return line.after(move |_| reply(end));
            }
            if let Some(c) = o.commands.iter().find(|c| c.name == command) {
                let text = tell::command(&c.name, &input::fill(c, words));
                parts.insert(1, Part::Text { text });
            }
        }
        // A cancellation that came before this one must not stop it.
        let _ = o.stopped.subscribe().wait_for(|n| *n >= stops).await;
        // Not with the door held: whoever closes the session holds the key and waits for the door.
        if o.stops.load(SeqCst) == stops
            && lock(&o.about).title.is_none()
            && let Some(name) = name
            && let Err(e) = self.set_title(id, &name).await
        {
            tracing::warn!(session = id, "The title was not saved: {}", e.message);
        }
        let door = o.door.lock().await;
        if o.stops.load(SeqCst) != stops {
            return line.after(move |_| reply(Ok(End::Stopped)));
        }
        if o.closed.load(SeqCst) {
            return line.after(move |_| reply(Err(closed())));
        }
        let busy = || agent_core::Error::new("session.busy", "The agent is working. Send this when it is done, or cancel first.");
        if o.agent.turn().is_some() {
            return line.after(move |_| reply(Err(busy())));
        }
        let ask = match line.asks(id, reply) {
            Ok(n) => n,
            Err(reply) => return line.after(move |_| reply(Err(busy()))),
        };
        let turn = o.agent.prompt(parts).await;
        // It came while the message was saved. Still with the door held, as later it could be for the turn after this one.
        if turn.is_ok() && o.stops.load(SeqCst) != stops {
            let _ = o.agent.stop().await;
        }
        drop(door);
        let end = match turn {
            Ok(turn) => {
                // The store was so slow that nobody waited for it.
                if o.closed.load(SeqCst) {
                    o.agent.leave();
                }
                tokio::select! {
                    biased;
                    end = turn.end() => end,
                    _ = cancelled.cancelled() => {
                        self.stop(o).await;
                        turn.end().await
                    }
                }
            }
            Err(e) => Err(e),
        };
        // Usually it was answered at the end of the turn.
        let Some(reply) = line.take_reply(id, ask) else { return };
        let end = match end {
            Ok(Some(end)) => Ok(end),
            // The question was told as text, so the answer is the next message.
            Ok(None) if matches!(o.agent.open_turn().await, Ok(Open::Question { .. })) => Ok(End::Done),
            Ok(None) => Err(left()),
            Err(e) => Err(e),
        };
        line.after(move |_| reply(end));
    }
    pub async fn stop(&self, o: &Opened) {
        o.stops.fetch_add(1, SeqCst);
        self.stop_now(o).await;
    }
    /// After it was counted.
    pub async fn stop_now(&self, o: &Opened) {
        if let Err(e) = o.agent.stop().await {
            tracing::warn!(session = o.agent.id(), "The turn could not be stopped: {e}");
        }
        o.stopped.send_modify(|n| *n += 1);
    }

    async fn own(&self, line: &Arc<Line>, o: &Opened, name: &str, words: &str, stops: u64) -> agent_core::Result<End> {
        let _door = o.door.lock().await;
        if o.closed.load(SeqCst) {
            return Err(closed());
        }
        let id = o.agent.id();
        if name != "poke" && o.agent.turn().is_some() {
            return Err(agent_core::Error::new("session.busy", "The agent is working."));
        }
        match name {
            "compact" => {
                let before = self.store.entries(id, 0).await?.len();
                if !line.command(id, true) {
                    return Err(agent_core::Error::new("session.busy", "The agent is working."));
                }
                *lock(&o.why) = "compact";
                let done = o.agent.shorten().await;
                line.command(id, false);
                done?;
                if o.stops.load(SeqCst) != stops {
                    return Ok(End::Stopped);
                }
                if self.store.entries(id, 0).await?.len() == before {
                    line.say(id, "There is nothing to shorten yet.");
                }
            }
            "context" => line.say(id, &self.context(o).await?),
            _ if words.is_empty() => line.say(id, &list(&o.agent.pokes().await?)),
            _ => {
                let (first, rest) = words.split_once(char::is_whitespace).unwrap_or((words, ""));
                let at = When::parse(json!({ "after": first }), &o.settings.zone, self.clock.now());
                let (when, prompt) = match at {
                    Ok(when) => (when, rest.trim()),
                    Err(_) => (When::Now, words),
                };
                let p = o.agent.poke(prompt, when, 1).await?;
                line.say(id, &list(&[p]));
            }
        }
        Ok(End::Done)
    }
    async fn context(&self, o: &Opened) -> agent_core::Result<String> {
        let (model, tools) = (model_of(o), o.agent.tools());
        let entries = self.store.entries(o.agent.id(), 0).await?;
        let messages = context::messages(&entries, &model);
        let weight = |f: fn(&Message) -> bool| {
            messages.iter().filter(|m| f(m)).map(|m| context::estimate("", &[], std::slice::from_ref(m))).sum::<u64>()
        };
        let (mcp, own): (Vec<_>, Vec<_>) = tools.iter().cloned().partition(|t| t.name.starts_with("mcp__"));
        let rows = [
            ("Instructions", context::estimate(&o.settings.instructions, &[], &[])),
            ("Tools", context::estimate("", &own, &[])),
            ("Tools of MCP servers", context::estimate("", &mcp, &[])),
            ("Messages to the agent", weight(|m| matches!(m, Message::User(_)))),
            ("Replies of the agent", weight(|m| matches!(m, Message::Reply(_)))),
            ("Results of tools", weight(|m| matches!(m, Message::Result { .. }))),
        ];
        let size = match self.sizes.get(&model) {
            Some(s) => s,
            None => self.model.info(&model).await.and_then(|i| i.context).unwrap_or(tell::SIZE),
        };
        let all: u64 = rows.iter().map(|r| r.1).sum();
        let mut text = format!("About {all} of {size} tokens ({} %) of `{model}` are used.\n\n| What | Tokens, about |\n|---|---|\n", all * 100 / size.max(1));
        for (what, tokens) in rows.iter().filter(|r| r.1 > 0) {
            text.push_str(&format!("| {what} | {tokens} |\n"));
        }
        let last = entries.iter().rev().find_map(|e| if let Item::Reply(r) = &e.item { r.usage.input } else { None });
        if let Some(n) = last {
            text.push_str(&format!("\nThe provider counted {n} tokens in the last request.\n"));
        }
        Ok(text)
    }

    /// `_io.twodb/poke`
    pub async fn poke(&self, o: &Opened, r: crate::serve::PokeRequest) -> Result<serde_json::Value, Error> {
        let id = || r.id.clone().ok_or_else(|| wrong("`id` is missing."));
        let mut made = None;
        let done = match r.action.as_str() {
            "add" => {
                let when = When::parse(r.when.clone().unwrap_or_else(|| json!({})), r.zone.as_ref().unwrap_or(&o.settings.zone), self.clock.now()).map_err(wrong)?;
                let p = o.agent.poke(r.prompt.clone().unwrap_or_default(), when, r.times.unwrap_or(1)).await;
                p.map(|p| made = Some(p))
            }
            "list" => Ok(()),
            "cancel" => o.agent.cancel_poke(&id()?).await,
            "now" => o.agent.poke_now(&id()?).await,
            "pause" => o.agent.pause_pokes(r.paused.unwrap_or(true)).await,
            other => return Err(wrong(format!("There is no action `{other}`."))),
        };
        done.map_err(error)?;
        let mut out = json!({ "pokes": o.agent.pokes().await.map_err(error)? });
        if let Some(p) = made {
            out["poke"] = json!(p);
        }
        Ok(out)
    }
}
pub fn left() -> agent_core::Error {
    agent_core::Error::new("turn.left", "The session was closed. The turn goes on when it is opened again.")
}
pub fn closed() -> agent_core::Error {
    agent_core::Error::new("session.closed", "The session was closed. Nothing was saved.")
}
fn list(all: &[Poke]) -> String {
    let one = |p: &Poke| {
        let when = match (&p.when, p.next) {
            (_, _) if p.paused => "paused".into(),
            (When::Job { job }, _) => format!("when the job {job} ends"),
            (When::Command { command, .. }, _) => format!("when `{command}` succeeds"),
            (_, Some(at)) => time(at),
            _ => "soon".into(),
        };
        format!("- {when}: {}\n", show::line(&p.prompt))
    };
    if all.is_empty() { "Nothing is planned.".into() } else { all.iter().map(one).collect() }
}
pub fn time(ms: i64) -> String {
    let t = chrono::DateTime::from_timestamp_millis(ms).unwrap_or_default();
    t.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
