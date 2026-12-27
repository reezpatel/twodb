#![doc = include_str!("../README.md")]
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
pub use methods::register;
pub use model::{Router, info as model_info};
pub use run::place;
#[doc(hidden)]
pub use rows::{ChatRow, EntryRow};
pub use tools::{act, look, remember};

use std::{future::Future, time::Duration};
use twodb_sdk::{Error, Has, Plugin, Requires, Result, capability};

type Cx<P> = twodb_sdk::Cx<P>;

/// A plugin that has a chat with an agent.
pub trait ChatAgent: Plugin<Contract: Chats> + Has<capability::Db> + Has<capability::Queue> + Requires<<Self as twodb_sdk::PluginInfo>::Contract> + Requires<tworouter_api::Contract> {
    /// The model, instructions and tools of the agent, for the user who chats. Called each time it starts to work. An error is shown to the user.
    fn settings(cx: twodb_sdk::Cx<Self>) -> impl Future<Output = Result<Settings>> + Send;
    /// Saved prompts for `/`.
    fn commands() -> Vec<Command> {
        vec![]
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
    pub name: &'static str,
    pub description: &'static str,
    /// What to write after it, e.g. `month`.
    pub hint: Option<&'static str>,
    pub prompt: &'static str,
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
