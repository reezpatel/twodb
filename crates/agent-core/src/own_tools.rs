//! Tools that belong to the loop itself.
use crate::agent::turn::{Halt, Work};
use crate::agent::{Asking, Settings, lock};
use crate::due;
use crate::{Answer, Asked, Call, Item, Output, Poke, Question, Result, State, Step, ToolInfo, When, new_id};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use std::sync::atomic::Ordering::SeqCst;
use tokio::sync::oneshot;
use tokio_util::sync::CancellationToken;

/// How deep sub-agents can be nested.
const LEVELS: u32 = 3;
const LONGEST_SLEEP: i64 = 3600;
const MOST_POKES: usize = 50;
const DAY: i64 = 24 * 60 * 60 * 1000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Own {
    AskUser,
    UpdatePlan,
    ReadSkill,
    Compact,
    Sleep,
    Poke,
    ListPokes,
    CancelPoke,
    ListSubagents,
    SpawnSubagent,
    WaitSubagent,
    CheckSubagent,
    StopSubagent,
}

/// What a tool did. All of it is saved in one step.
pub(crate) struct Done {
    pub output: Output,
    pub items: Vec<Item>,
    pub pokes: Option<ChangePokes>,
}
type ChangePokes = Box<dyn FnOnce(&mut Vec<Poke>) + Send>;
impl From<Output> for Done {
    fn from(output: Output) -> Self {
        Done { output, items: vec![], pokes: None }
    }
}

/// These wait for something outside, so they run after all others of the same reply.
pub(crate) fn comes_last(name: &str) -> bool {
    name == Own::AskUser.name() || name == Own::Sleep.name()
}
/// The input of a call. An error is a text for the model.
pub(crate) fn input(raw: &str) -> Result<Value, String> {
    if raw.trim().is_empty() {
        return Ok(json!({}));
    }
    match serde_json::from_str::<Value>(raw) {
        Ok(v) if v.is_object() => Ok(v),
        Ok(_) => Err("It was not run: the input must be a JSON object.".into()),
        Err(e) => Err(format!("It was not run: the input is not valid JSON ({e}).")),
    }
}
fn read<T: DeserializeOwned>(input: Value) -> Result<T, String> {
    serde_json::from_value(input).map_err(|e| format!("The input is wrong: {e}."))
}
/// What a call of `ask_user` asks. An error is a text for the model.
pub fn questions(input: Value) -> Result<Vec<Question>, String> {
    #[derive(Deserialize)]
    struct In {
        questions: Vec<Question>,
    }
    let q = read::<In>(input)?.questions;
    if !(1..=5).contains(&q.len()) || q.iter().any(|q| q.question.trim().is_empty()) {
        return Err("Ask one to five questions, each with a text.".into());
    }
    Ok(q)
}
pub(crate) fn answered(questions: &[Question], answers: &[Answer]) -> Output {
    let one = |(i, q): (usize, &Question)| {
        let a = match answers.get(i) {
            Some(Answer::Given { chosen, text }) => {
                let all: Vec<&str> = chosen.iter().map(String::as_str).chain(Some(text.trim())).filter(|t| !t.is_empty()).collect();
                all.join("\n")
            }
            _ => String::new(),
        };
        let a = if a.is_empty() { "Skipped, decide yourself and say what you chose." } else { &a };
        format!("Question: {}\nAnswer: {a}", q.question)
    };
    let texts: Vec<String> = questions.iter().enumerate().map(one).collect();
    Output { show: Some(json!({ "answers": answers })), ..Output::text(texts.join("\n\n")) }
}
fn away(questions: &[Question]) -> Output {
    let one = |q: &Question| match q.options.first() {
        Some(o) => format!("Question: {}\nTake: {o}", q.question),
        None => format!("Question: {}\nDecide yourself.", q.question),
    };
    let texts: Vec<String> = questions.iter().map(one).collect();
    let text = format!("The user is away and did not answer. This is not an answer of the user. Say later what was decided.\n\n{}", texts.join("\n\n"));
    Output { show: Some(json!({ "away": true })), ..Output::text(text) }
}

/// `90s`, `10m`, `2h`, `1d`, in ms.
fn duration(t: &str) -> Result<i64, String> {
    let wrong = || format!("`{t}` is no duration. Write it like `30s`, `10m`, `2h` or `1d`.");
    let t = t.trim();
    let digits = t.bytes().take_while(u8::is_ascii_digit).count();
    let unit = match t[digits..].trim() {
        "s" => 1000,
        "m" => 60_000,
        "h" => 3_600_000,
        "d" => DAY,
        _ => return Err(wrong()),
    };
    t[..digits].parse::<i64>().ok().and_then(|n| n.checked_mul(unit)).ok_or_else(wrong)
}

#[derive(Deserialize)]
struct PokeIn {
    prompt: String,
    #[serde(default)]
    when: WhenIn,
    times: Option<u32>,
}
#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct WhenIn {
    after: Option<String>,
    cron: Option<String>,
    job: Option<String>,
    command: Option<String>,
    every: Option<String>,
    until: Option<String>,
}
impl When {
    /// Reads it as the tool `poke` takes it, e.g. `{ "after": "10m" }`. The error is a text for whoever wrote it.
    pub fn parse(input: Value, zone: &str, now: i64) -> Result<When, String> {
        read::<WhenIn>(input)?.read(zone, now)
    }
}
impl WhenIn {
    fn read(self, zone: &str, now: i64) -> Result<When, String> {
        if self.command.is_none() && (self.every.is_some() || self.until.is_some()) {
            return Err("`every` and `until` belong to `command`.".into());
        }
        Ok(match (self.after, self.cron, self.job, self.command) {
            (None, None, None, None) => When::Now,
            (Some(t), None, None, None) => When::After { ms: duration(&t)? },
            (None, Some(cron), None, None) => When::Cron { cron, zone: zone.into() },
            (None, None, Some(job), None) => When::Job { job },
            (None, None, None, Some(command)) => {
                let every = self.every.as_deref().map_or(Ok(30_000), duration)?;
                let until = now.saturating_add(self.until.as_deref().map_or(Ok(DAY), duration)?);
                When::Command { command, every, until }
            }
            _ => return Err("`when` takes only one of `after`, `cron`, `job` and `command`.".into()),
        })
    }
}

impl Work {
    pub(crate) async fn own(&mut self, o: Own, call: &Call, input: Value, sleeps: Option<i64>) -> Result<Done, Halt> {
        // What the model did wrong becomes the result.
        let out = match o {
            Own::AskUser => self.ask_user(call, input).await?,
            Own::Sleep => self.sleep(call, input, sleeps).await?,
            Own::UpdatePlan => plan(input),
            Own::ReadSkill => self.skill(input),
            Own::Compact => {
                self.a.shorten.store(true, SeqCst);
                Ok(Output::text("The conversation is shortened before your next step.").into())
            }
            Own::Poke => self.poke(input).await?,
            Own::ListPokes => Ok(Output::text(crate::pokes::told(&self.a.list_pokes().await?)).into()),
            Own::CancelPoke => self.cancel(input).await?,
            Own::ListSubagents => self.list_subagents().await?,
            Own::SpawnSubagent => self.spawn_subagent(call, input).await?,
            Own::WaitSubagent => self.wait_subagent(input).await?,
            Own::CheckSubagent => self.check_subagent(input).await?,
            Own::StopSubagent => self.stop_subagent(input).await?,
        };
        Ok(out.unwrap_or_else(|why| Output::failed(why).into()))
    }

    async fn ask_user(&mut self, call: &Call, input: Value) -> Result<Result<Done, String>, Halt> {
        let questions = match questions(input) {
            Ok(q) => q,
            Err(why) => return Ok(Err(why)),
        };
        let a = self.a.clone();
        let Some(ask) = &a.parts().ask else { return Ok(Err("Nobody can be asked here.".into())) };
        let (tell, mut told) = oneshot::channel();
        let began = a.now();
        *lock(&self.run.question) = Asking::Open(call.id.clone(), tell);
        a.set_state(State::Waiting { call: call.id.clone(), questions: questions.clone() });
        let asked = self
            .or_leave(async {
                tokio::select! {
                    biased;
                    Ok(answers) = &mut told => Asked::Answers(answers),
                    asked = ask.ask(&a.id, &call.id, &questions) => asked,
                }
            })
            .await;
        self.idle += a.now() - began;
        let asked = {
            let mut q = lock(&self.run.question);
            let answered = !matches!(std::mem::take(&mut *q), Asking::Open(..));
            match asked {
                Err(Halt::Stop) | Ok(Asked::Stop) => return Err(Halt::Stop),
                // Somebody answered through the agent in the same moment, and was told that it counts.
                asked if answered => match (told.try_recv(), asked) {
                    (Ok(answers), _) => Asked::Answers(answers),
                    (Err(_), asked) => asked?,
                },
                Err(Halt::Leave) | Ok(Asked::Later) => {
                    *q = Asking::Left(call.id.clone());
                    return Err(Halt::Leave);
                }
                asked => asked?,
            }
        };
        a.set_state(State::Working);
        Ok(Ok(match asked {
            Asked::Answers(answers) => answered(&questions, &answers).into(),
            _ => away(&questions).into(),
        }))
    }

    async fn sleep(&mut self, call: &Call, input: Value, saved: Option<i64>) -> Result<Result<Done, String>, Halt> {
        #[derive(Deserialize)]
        struct In {
            seconds: i64,
            #[serde(default)]
            reason: String,
        }
        let i: In = match read(input) {
            Ok(i) => i,
            Err(why) => return Ok(Err(why)),
        };
        if !(1..=LONGEST_SLEEP).contains(&i.seconds) {
            return Ok(Err(format!("`seconds` must be from 1 to {LONGEST_SLEEP}. For longer, use `poke` and end your turn.")));
        }
        let a = self.a.clone();
        let mut woken = self.woken(&call.id);
        if !woken {
            let until = match saved {
                Some(until) => until,
                None => {
                    let until = a.now() + i.seconds * 1000;
                    self.save(vec![Item::Sleeping { call: call.id.clone(), until, reason: i.reason.clone() }]).await?;
                    until
                }
            };
            let (wake, began) = (CancellationToken::new(), a.now());
            self.sleeping(Some(wake.clone()));
            a.set_state(State::Sleeping { call: call.id.clone(), until, reason: i.reason });
            let slept = self
                .or_leave(async {
                    tokio::select! {
                        _ = wake.cancelled() => {}
                        _ = a.parts().clock.until(until) => {}
                    }
                })
                .await;
            self.sleeping(None);
            self.idle += a.now() - began;
            // Somebody was told that the sleep is over, so it must not go on later.
            if let Err(h) = slept
                && !(matches!(h, Halt::Leave) && wake.is_cancelled())
            {
                return Err(h);
            }
            woken = a.now() < until;
            a.set_state(State::Working);
        }
        // The same text either way. Only screens see the difference.
        let show = woken.then(|| json!({ "shortened": true }));
        Ok(Ok(Output { show, ..Output::text(format!("You slept for {} seconds.", i.seconds)) }.into()))
    }

    fn skill(&self, input: Value) -> Result<Done, String> {
        #[derive(Deserialize)]
        struct In {
            name: String,
        }
        let name = read::<In>(input)?.name;
        match self.a.ready().s.skills.iter().find(|s| s.name == name) {
            Some(s) => Ok(Output::text(&s.text).into()),
            None => Err(format!("There is no skill `{name}`.")),
        }
    }

    async fn poke(&self, input: Value) -> Result<Result<Done, String>, Halt> {
        let have = self.a.list_pokes().await?.len();
        let new = || {
            let i: PokeIn = read(input)?;
            let now = self.a.now();
            let when = i.when.read(&self.a.ready().s.zone, now)?;
            self.a.allowed(&when, have).map_err(|e| e.message)?;
            if matches!(when, When::Cron { .. }) && i.times.is_none() {
                return Err("A poke with `cron` must say how often it comes: `times`.".to_owned());
            }
            due::new_poke(new_id(&*self.a.parts().clock), i.prompt, when, i.times.unwrap_or(1), now).map_err(|e| e.message)
        };
        let p = match new() {
            Ok(p) => p,
            Err(why) => return Ok(Err(why)),
        };
        let output = Output::text(format!("Saved. It comes once your turn is over.\n{}", crate::pokes::told(std::slice::from_ref(&p))));
        Ok(Ok(Done { output, items: vec![], pokes: Some(Box::new(move |all| all.push(p))) }))
    }
    async fn cancel(&self, input: Value) -> Result<Result<Done, String>, Halt> {
        #[derive(Deserialize)]
        struct In {
            id: String,
        }
        let id = match read::<In>(input) {
            Ok(i) => i.id,
            Err(why) => return Ok(Err(why)),
        };
        if !self.a.list_pokes().await?.iter().any(|p| p.id == id) {
            return Ok(Err(format!("There is no poke `{id}`. It may have come already.")));
        }
        let output = Output::text("Cancelled. It does not come any more.");
        Ok(Ok(Done { output, items: vec![], pokes: Some(Box::new(move |all| all.retain(|p| p.id != id))) }))
    }
}
fn plan(input: Value) -> Result<Done, String> {
    #[derive(Deserialize)]
    struct In {
        steps: Vec<Step>,
    }
    let steps = read::<In>(input)?.steps;
    Ok(Done { output: Output::text("The plan is saved."), items: vec![Item::Plan { steps }], pokes: None })
}

impl crate::agent::Inner {
    /// Whether one more such poke can be taken.
    pub(crate) fn allowed(&self, when: &When, have: usize) -> Result<()> {
        if have >= MOST_POKES {
            return Err(crate::Error::new("poke.many", format!("There are already {MOST_POKES} pokes. Cancel some first.")));
        }
        if matches!(when, When::Job { .. } | When::Command { .. }) && self.parts().conditions.is_none() {
            return Err(crate::Error::new("poke.wrong", "Pokes cannot wait for jobs or commands here."));
        }
        Ok(())
    }
}

impl Own {
    pub const ALL: [Own; 13] = [
        Own::AskUser,
        Own::UpdatePlan,
        Own::ReadSkill,
        Own::Compact,
        Own::Sleep,
        Own::Poke,
        Own::ListPokes,
        Own::CancelPoke,
        Own::ListSubagents,
        Own::SpawnSubagent,
        Own::WaitSubagent,
        Own::CheckSubagent,
        Own::StopSubagent,
    ];
    pub fn name(self) -> &'static str {
        match self {
            Own::AskUser => "ask_user",
            Own::UpdatePlan => "update_plan",
            Own::ReadSkill => "read_skill",
            Own::Compact => "compact",
            Own::Sleep => "sleep",
            Own::Poke => "poke",
            Own::ListPokes => "list_pokes",
            Own::CancelPoke => "cancel_poke",
            Own::ListSubagents => "list_subagents",
            Own::SpawnSubagent => "spawn_subagent",
            Own::WaitSubagent => "wait_subagent",
            Own::CheckSubagent => "check_subagent",
            Own::StopSubagent => "stop_subagent",
        }
    }
    /// Has an effect that is not saved together with its result. All others can simply run again after a crash.
    pub fn is_started(self) -> bool {
        self == Own::SpawnSubagent
    }
    /// Those a sub-agent always has, whatever its list of tools says.
    pub fn harmless(self) -> bool {
        matches!(self, Own::UpdatePlan | Own::ReadSkill | Own::Compact)
    }
    pub fn offered(self, s: &Settings, level: u32, asks: bool) -> bool {
        let fits = match self {
            Own::AskUser => level == 0 && asks,
            Own::ReadSkill => !s.skills.is_empty(),
            Own::Poke | Own::ListPokes | Own::CancelPoke => level == 0,
            Own::ListSubagents | Own::SpawnSubagent | Own::WaitSubagent | Own::CheckSubagent | Own::StopSubagent => level < LEVELS,
            _ => true,
        };
        fits && !s.without.iter().any(|w| w == self.name())
    }

    pub fn info(self, s: &Settings, conditions: bool) -> ToolInfo {
        let text = |what: &str| json!({ "type": "string", "description": what });
        let (description, properties, required): (String, Value, &[&str]) = match self {
            Own::AskUser => (
                "Asks the user and waits for the answer. Use it only if you cannot find out or sensibly decide something yourself, and ask everything \
                 at once. Put the option you recommend first. The user can always answer with own text. Never ask for passwords or keys."
                    .into(),
                json!({ "questions": { "type": "array", "minItems": 1, "maxItems": 5, "items": {
                    "type": "object",
                    "properties": {
                        "question": { "type": "string" },
                        "options": { "type": "array", "items": { "type": "string" } },
                        "multiple": { "type": "boolean", "description": "Several options may be chosen." },
                    },
                    "required": ["question"],
                } } }),
                &["questions"],
            ),
            Own::UpdatePlan => (
                "Shows the user your list of steps. Use it for work with several steps, and again whenever a step is begun or done. Always give the \
                 whole list. Not needed for small tasks."
                    .into(),
                json!({ "steps": { "type": "array", "items": {
                    "type": "object",
                    "properties": { "text": { "type": "string" }, "state": { "enum": ["open", "doing", "done"] } },
                    "required": ["text", "state"],
                } } }),
                &["steps"],
            ),
            Own::ReadSkill => {
                let all: String = s.skills.iter().map(|s| format!("\n- {}: {}", s.name, s.description)).collect();
                (
                    format!("Loads instructions for a special task. Read the one that fits before you begin with such a task. There are:{all}"),
                    json!({ "name": { "type": "string" } }),
                    &["name"],
                )
            }
            Own::Compact => (
                "Shortens this conversation: a summary takes the place of its older part. Use it between two tasks when much of the conversation is \
                 no longer needed, not in the middle of one. It also happens by itself when there is no room left."
                    .into(),
                json!({}),
                &[],
            ),
            Own::Sleep => (
                "Waits inside your turn, e.g. 30 seconds until a deployment is ready. At most an hour. To wait for longer, or for something to happen, \
                 use `poke` if you have it, and end your turn."
                    .into(),
                json!({
                    "seconds": { "type": "integer", "minimum": 1, "maximum": LONGEST_SLEEP },
                    "reason": text("Why you wait. The user sees it."),
                }),
                &["seconds", "reason"],
            ),
            Own::Poke => {
                let mut when = json!({
                    "after": text("After this time, e.g. `10m`, `2h` or `1d`."),
                    "cron": text(&format!("At these times, e.g. `0 9 * * 1-5`, in the time zone {}. Needs `times`.", s.zone)),
                });
                if conditions {
                    when["job"] = text("The id of a background job: when it ends.");
                    when["command"] = text("When this shell command ends with 0. It is run again and again, so it must only look and change nothing.");
                    when["every"] = text("How often the command is run, e.g. `30s`, which is also the default. At least `5s`.");
                    when["until"] = text("How long to try the command, e.g. `2h`. Then you are told that it did not happen. `1d` if not given.");
                }
                (
                    "Gives you a prompt later, in a new turn, once this one is over. Use it to go on after a longer time or when something has happened, \
                     and then end your turn. For a short wait use `sleep`."
                        .into(),
                    json!({
                        "prompt": text("What you should do then. Write everything you need to know."),
                        "when": {
                            "type": "object",
                            "description": "Only one kind. Empty: as soon as this turn is over.",
                            "properties": when,
                        },
                        "times": { "type": "integer", "minimum": 1, "maximum": 1000, "description": "How often in all. Only for `cron`." },
                    }),
                    &["prompt"],
                )
            }
            Own::ListPokes => ("Lists the pokes that are still to come.".into(), json!({}), &[]),
            Own::CancelPoke => {
                ("Cancels a poke that is no longer needed.".into(), json!({ "id": text("From `poke` or `list_pokes`.") }), &["id"])
            }
            Own::ListSubagents => {
                ("Lists the kinds of sub-agents, and the sub-agents you started with their state.".into(), json!({}), &[])
            }
            Own::SpawnSubagent => {
                let all: String = s.agents.iter().map(|a| format!("\n- {}: {}", a.name, a.description)).collect();
                let kinds = if all.is_empty() { String::new() } else { format!(" Kinds:{all}") };
                (
                    format!(
                        "Gives a task to another agent that works at the same time as you, in the same place. Use it for larger parts that do not depend \
                         on each other, or to keep long searches out of your conversation. Not for something you can do in a few steps. It sees only \
                         the task, not this conversation, and it cannot ask anybody. You get its last message with `wait_subagent`, or in a new turn \
                         after this one.{kinds}"
                    ),
                    json!({
                        "task": text("The whole task, with everything it needs to know and what it should answer."),
                        "title": text("A few words, for the user."),
                        "agent": text("The name of a kind. Without it, the sub-agent is like you."),
                    }),
                    &["task", "title"],
                )
            }
            Own::WaitSubagent => (
                "Waits until sub-agents are finished and gives their answers. Use it when you cannot go on without them.".into(),
                json!({ "ids": { "type": "array", "items": { "type": "string" }, "description": "All of them, if not given." } }),
                &[],
            ),
            Own::CheckSubagent => (
                "Tells what a sub-agent is doing, without waiting. Not needed to get its answer.".into(),
                json!({ "id": { "type": "string" } }),
                &["id"],
            ),
            Own::StopSubagent => {
                ("Stops a sub-agent whose work is no longer needed.".into(), json!({ "id": { "type": "string" } }), &["id"])
            }
        };
        let input = json!({ "type": "object", "properties": properties, "required": required });
        ToolInfo { name: self.name().into(), description, input }
    }
}
