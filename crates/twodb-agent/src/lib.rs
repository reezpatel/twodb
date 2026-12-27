#![doc = include_str!("../README.md")]
mod chats;
mod fold;
mod live;
mod methods;
mod model;
mod rows;
mod run;
mod store;
#[doc(hidden)]
pub mod testing;
mod tools;

pub use agent_api::{Chat, ChatInfo, Chats, Found, FoundFile};
pub use agent_core::{self, Settings, Skill};
pub use chats::*;
pub use methods::{register, register_agents};
pub use model::{Router, info as model_info};
#[doc(hidden)]
pub use rows::{ChatRow, EntryRow};
pub use tools::{act, look, remember};

use std::{future::Future, time::Duration};
use agent_api::{PromptPart, QuestionCard, Queued, RunsAgents, Status};
use twodb_sdk::{Error, Has, Id, Plugin, Requires, Result, Tx, UserId, capability};

type Cx<P> = twodb_sdk::Cx<P>;

/// A plugin that has a chat with an agent.
pub trait ChatAgent: Plugin<Contract: RunsAgents> + Has<capability::Db> + Has<capability::Queue> + Requires<<Self as twodb_sdk::PluginInfo>::Contract> + Requires<tworouter_api::Contract> {
    /// The model, instructions and tools of the agent, for the user who chats. Called each time it starts to work. An error is shown to the user.
    fn settings(cx: twodb_sdk::Cx<Self>, chat: Id<Chat>) -> impl Future<Output = Result<Settings>> + Send;
    /// Saved prompts for `/`.
    fn commands(_cx: twodb_sdk::Cx<Self>) -> impl Future<Output = Result<Vec<Command>>> + Send {
        async { Ok(vec![]) }
    }
    /// What the model gets besides the text of a message, e.g. its pictures.
    fn attach(_cx: twodb_sdk::Cx<Self>, _parts: Vec<PromptPart>) -> impl Future<Output = Result<Vec<agent_core::Part>>> + Send {
        async { Ok(vec![]) }
    }
    /// Told to the model with each new message, but not shown, e.g. the time. `messages`: ids of what becomes this turn, also of notes.
    fn aside(_cx: twodb_sdk::Cx<Self>, _chat: Id<Chat>, _messages: Vec<String>) -> impl Future<Output = Result<Option<String>>> + Send {
        async { Ok(None) }
    }
    /// Called in each transaction that changes a chat, after the change. For tables of the plugin that follow from it. An error undoes the change.
    fn changed(_tx: &Tx<Self>, _: &Changed) -> Result<()> {
        Ok(())
    }
    /// For `@`: things of this plugin that this user may see, e.g. accounts. `path` is what gets into the message.
    fn find(_cx: twodb_sdk::Cx<Self>, _text: String) -> impl Future<Output = Result<Found>> + Send {
        async { Ok(Found { files: vec![], cut: false }) }
    }
    /// After this time, the work goes on in another job. For tests.
    #[doc(hidden)]
    fn part() -> Duration {
        run::PART
    }
}

/// `/name some words` sends `prompt`, with `$ARGUMENTS` replaced by the words, and `$1`, `$2`, .. by single ones.
#[derive(Debug, Clone)]
pub struct Command {
    pub name: String,
    pub description: String,
    /// What to write after it, e.g. `month`.
    pub hint: Option<String>,
    pub prompt: String,
}

/// See [`ChatAgent::changed`].
pub struct Changed<'a> {
    pub chat: Id<Chat>,
    pub user: UserId,
    /// The chat as it is now.
    pub info: &'a ChatInfo,
    pub status: Status,
    pub about: Option<&'a str>,
    pub question: Option<&'a QuestionCard>,
    /// Messages that wait.
    pub queue: &'a [Queued],
    /// Something waits and will become a turn by itself.
    pub goes_on: bool,
    /// The last number of the log.
    pub last: u64,
    /// New in the conversation.
    pub entries: &'a [agent_core::Entry],
    /// Ids of messages that became a turn just now.
    pub taken: &'a [String],
}

fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}
fn missing() -> Error {
    Error::new("chat.missing", "This chat does not exist.")
}
fn wrong(why: &'static str) -> Error {
    Error::new("chat.wrong", why)
}
