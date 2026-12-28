#![doc = include_str!("../README.md")]
mod agent;
mod clock;
pub mod context;
pub mod due;
mod error;
mod events;
mod item;
mod memory;
mod model;
mod openai;
mod own_tools;
mod pokes;
mod saved;
mod sqlite;
mod store;
mod subagents;
pub mod testing;
mod tool;

#[doc(hidden)]
pub use async_trait::async_trait;
pub use agent::{Agent, Agents, AgentsBuilder, Exchange, Limits, Open, Settings, Skill, SubAgent, Turn};
pub use clock::{Clock, SystemClock};
pub use error::{Error, Result};
pub use events::{Event, Events, State, silent};
pub use item::{Answer, Call, End, Entry, Image, Item, Origin, Output, Part, Question, Reply, Step, StepState, Usage};
pub use memory::MemoryStore;
pub use model::{Effort, Finish, Message, Model, ModelError, ModelEvent, ModelInfo, ModelRequest, ModelStream, Problem, Quota, QuotaLimit};
pub use openai::{OpenAi, Replies};
pub use own_tools::questions;
pub use saved::fill;
pub use sqlite::SqliteStore;
pub use store::{Change, Poke, Session, Store, When};
pub use tool::{Ask, Asked, Conditions, Checked, Tool, ToolCx, ToolInfo};

/// Sorts by time. For sessions, pokes and everything else that needs an id.
pub fn new_id(clock: &dyn Clock) -> String {
    let mut random = [0u8; 8];
    getrandom::fill(&mut random).expect("the system has random numbers");
    format!("{:012x}{:016x}", clock.now(), u64::from_be_bytes(random))
}
