//! The chat with the agent of a board, which everybody who sees the board shares, and what this agent is set up with.
use crate::{Board, Contract};
pub use agent_api::{Answered, Chat, ChatInfo, OpenPiece, PromptPart};
use twodb_contract::prelude::*;

#[job("layers.agent.run", agent, retry = 5, minutes = 30)]
pub struct RunAgent { pub chat: Id<Chat> }

/// The chat of a board, as it is now.
#[method("layers.chat.get", public, interactive_only, spaces = "none", tool = false)]
pub struct GetChat { pub board: Id<Board> }
impl Returns for GetChat { type Output = ChatInfo; type Error = Error; }
/// Everything in the log after `after`, then what comes. At most `most` old ones, the newest.
#[method("layers.chat.open", public, stream, interactive_only, spaces = "none", tool = false)]
pub struct OpenChat { pub board: Id<Board>, #[serde(default)] pub after: u64, pub most: Option<u32> }
impl Streams for OpenChat { type Item = OpenPiece; type Error = Error; }
/// Asks the agent. Waits in the queue if it works. `message` is made by the app: sent twice, it counts once.
#[method("layers.chat.prompt", public, interactive_only, spaces = "none", tool = false)]
pub struct PromptChat { pub board: Id<Board>, pub message: String, pub parts: Vec<PromptPart> }
impl Returns for PromptChat { type Output = ChatInfo; type Error = Error; }
/// The first answer counts.
#[method("layers.chat.answer", public, interactive_only, spaces = "none", tool = false)]
pub struct AnswerChat { pub board: Id<Board>, pub question: String, pub answers: Vec<Answered> }
impl Returns for AnswerChat { type Output = (); type Error = Error; }
#[method("layers.chat.stop", public, interactive_only, spaces = "none", tool = false)]
pub struct StopChat { pub board: Id<Board> }
impl Returns for StopChat { type Output = (); type Error = Error; }
/// Interrupts the agent and sends what waits.
#[method("layers.chat.send_now", public, interactive_only, spaces = "none", tool = false)]
pub struct SendChatNow { pub board: Id<Board> }
impl Returns for SendChatNow { type Output = (); type Error = Error; }
/// Replaces a waiting message, or removes it if there are no parts.
#[method("layers.chat.change_queue", public, interactive_only, spaces = "none", tool = false)]
pub struct ChangeChatQueue { pub board: Id<Board>, pub message: String, pub parts: Vec<PromptPart> }
impl Returns for ChangeChatQueue { type Output = (); type Error = Error; }
/// Forgets the conversation of a board, for everybody. The diagrams stay.
#[method("layers.chat.clear", public, interactive_only, spaces = "none", tool = false)]
pub struct ClearChat { pub board: Id<Board> }
impl Returns for ClearChat { type Output = (); type Error = Error; }

#[data]
#[derive(Copy, Eq)]
pub enum Thinking { Off, Low, Medium, High, Max }

/// What is left out is taken from the workspace, and for the workspace it is the usual.
#[data]
#[derive(Default)]
pub struct AgentConfig {
    /// `<connection>/<model>` of TwoRouter.
    #[serde(default)] pub model: Option<String>,
    #[serde(default)] pub thinking: Option<Thinking>,
    #[serde(default)] pub instructions: Option<String>,
    /// Ids of skills of Decode. Usually all that count for this agent.
    #[serde(default)] pub skills: Option<Vec<String>>,
    /// Ids of MCP servers of Decode. Usually all with an address that count for this agent.
    #[serde(default)] pub servers: Option<Vec<String>>,
    /// Names of the tools for the board. Usually all.
    #[serde(default)] pub tools: Option<Vec<String>>,
}
#[data]
pub struct AgentModel { pub id: String, pub name: String, pub thinks: bool }
#[data]
pub struct AgentChoice { pub id: String, pub name: String, pub about: String }
#[data]
pub struct AgentSetup {
    pub workspace: AgentConfig,
    /// Of the board that was asked for.
    pub board: AgentConfig,
    pub models: Vec<AgentModel>,
    /// Those that count for this agent. Which ones do is set in Decode.
    pub skills: Vec<AgentChoice>,
    pub servers: Vec<AgentChoice>,
    pub tools: Vec<AgentChoice>,
}
/// What the agent is set up with, and what can be chosen.
#[method("layers.agent.get", public, interactive_only, spaces = "none", tool = false)]
pub struct GetAgent { pub board: Option<Id<Board>> }
impl Returns for GetAgent { type Output = AgentSetup; type Error = Error; }
/// Sets up the agent for the workspace, or with `board` for one board.
#[method("layers.agent.save", public, interactive_only, spaces = "none", tool = false)]
pub struct SaveAgent { pub board: Option<Id<Board>>, pub config: AgentConfig }
impl Returns for SaveAgent { type Output = (); type Error = Error; }
