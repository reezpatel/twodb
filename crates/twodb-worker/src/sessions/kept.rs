//! What is saved of a session, next to its log.
use agent_core::Poke;
use serde::{Deserialize, Serialize};
use worker_api::*;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Kept {
    pub id: String,
    pub parent: Option<String>,
    pub agent: String,
    pub folder: String,
    pub title: String,
    /// The user gave it. Nothing else changes it any more.
    pub titled: bool,
    pub created: i64,
    pub used: i64,
    pub last: u64,
    pub seen: u64,
    pub archived: bool,
    pub status: Status,
    pub about: Option<String>,
    pub until: Option<i64>,
    #[serde(default)]
    pub retrying: bool,
    #[serde(default)]
    pub tag: Option<Tag>,

    /// Its id at the agent.
    pub remote: Option<String>,
    /// The agent is ours: it numbers what it saves, and goes on by itself after it was started again.
    pub ours: bool,
    /// Everything up to this entry of our agent is in the log.
    pub upto: u64,
    pub turn: Option<Turn>,
    /// Counts the turns.
    pub turns: u64,
    pub queue: Vec<Queued>,
    /// The device that sent the last message.
    pub device: Option<String>,
    /// The user stopped it, or the agent cannot be started. What waits is not sent by itself.
    pub hold: bool,
    pub question: Option<QuestionCard>,
    /// An answer that our agent may not have saved yet. If it asks the same again, it gets this.
    pub given: Option<(QuestionCard, Vec<Answered>)>,
    /// Prompts of pokes that are due. They come after the messages of the user.
    pub ready: Vec<Message>,
    /// The latest messages of the agent outside of a turn. It says them again each time it is started.
    pub told: Vec<String>,
    pub options: Vec<OptionInfo>,
    /// The mode is not one of the options for the agent, but has a method of its own.
    pub mode_apart: bool,
    /// What the user chose: option and value.
    pub chosen: Vec<(String, String)>,
    pub context: Option<ContextUse>,
    /// Kept by our agent. This is a copy.
    pub theirs: Vec<Poke>,
    /// Kept here.
    pub pokes: Vec<Poke>,
    pub notes: u64,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Turn {
    pub no: u64,
    /// What was sent. `None`: the agent began it by itself.
    pub sent: Option<Message>,
    /// The agent has the message for sure.
    pub began: bool,
    /// The user wants it to stop.
    pub stop: bool,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Message {
    pub parts: Vec<PromptPart>,
    pub from: Sender,
}

impl Kept {
    pub fn new(id: String, agent: String, folder: String, now: i64) -> Self {
        Kept {
            id, agent, folder, parent: None, title: String::new(), titled: false, created: now, used: now, last: 0, seen: 0, archived: false, status: Status::New,
            about: None, until: None, retrying: false, tag: None, remote: None, ours: false, upto: 0, turn: None, turns: 0, queue: vec![], device: None, hold: false, question: None, given: None, ready: vec![], told: vec![], options: vec![], mode_apart: false,
            chosen: vec![], context: None, theirs: vec![], pokes: vec![], notes: 0,
        }
    }
    pub fn info(&self, jobs: u32) -> SessionInfo {
        SessionInfo {
            id: self.id.clone(), parent: self.parent.clone(), agent: self.agent.clone(), folder: self.folder.clone(), title: self.title.clone(), status: self.status,
            about: self.about.clone(), until: self.until, retrying: self.retrying, tag: self.tag, created: self.created, used: self.used, last: self.last, seen: self.seen, archived: self.archived,
            queue: self.queue.clone(), options: self.options.clone(), context: self.context.clone(), pokes: self.all_pokes().count() as u32,
            next_poke: self.all_pokes().filter_map(time).min(), jobs,
        }
    }
    pub fn all_pokes(&self) -> impl Iterator<Item = &Poke> {
        self.theirs.iter().chain(&self.pokes)
    }
    pub fn set(&mut self, status: Status, about: Option<String>) {
        (self.status, self.about, self.until, self.retrying) = (status, about, None, false);
    }
    /// Some agents leave the mode out here.
    pub fn set_options(&mut self, mut new: Vec<OptionInfo>) {
        new.extend(self.options.iter().find(|o| self.mode_apart && o.id == super::say::MODE).cloned());
        self.options = new;
    }
    pub fn busy(&self) -> bool {
        matches!(self.status, Status::Working | Status::Waiting | Status::Sleeping)
    }
    /// Something waits that may be sent.
    pub fn sends(&self) -> bool {
        !(self.queue.is_empty() && self.ready.is_empty() || self.hold || self.archived)
    }
    /// After nothing runs and nothing is sent any more.
    pub fn settle(&mut self) {
        if self.turn.is_none() && self.question.is_none() && self.busy() && !self.sends() {
            self.set(if self.turns == 0 { Status::New } else { Status::Stopped }, None);
        }
    }
}
/// When something has to be done for it.
pub fn time(p: &Poke) -> Option<i64> {
    if p.paused { None } else { p.next.or(p.due.as_ref().map(|_| p.created)) }
}
