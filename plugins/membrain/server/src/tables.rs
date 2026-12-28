//! Only the server has them, and each row belongs to one user. A conversation itself is in the tables of `twodb-agent`; what is here follows from it.
use decode_api::WorkerRow;
use membrain_api::*;
use serde_json::Value;
use twodb_contract::prelude::*;

/// Of a chat. The id is made from the user, so there is one.
#[table(visible = "owner", owner = "user_id")]
pub struct NoraRow {
    pub id: Id<NoraRow>,
    pub user_id: UserId,
    /// Those of her last message, for everything that she does.
    pub spaces: Json<Vec<SpaceId>>,
    /// See `Status`.
    pub status: String,
    /// In a few words, while she works.
    pub about: Option<String>,
    /// The last number of a message, and how often a message was changed.
    pub number: i64,
    pub changes: i64,
    pub seen: i64,
    /// Of the turn that runs, or the last one: where it begins, and whose result it is about.
    pub turn_entry: i64,
    pub after_id: Option<Id<Niri>>,
    /// She sent a message in this turn.
    pub sent: bool,
    /// What she wrote beside a question.
    pub beside: String,
    pub question_id: Option<Id<Message>>,
}
#[table(visible = "owner", owner = "user_id", index = "user_id, number", index = "user_id, changed")]
pub struct MessageRow {
    pub id: Id<Message>,
    pub user_id: UserId,
    pub number: i64,
    pub changed: i64,
    pub at: i64,
    pub nora: bool,
    pub text: String,
    /// See `MessageState`.
    pub state: String,
    pub images: Json<Vec<Id<Image>>>,
    pub buttons: Json<Vec<KeptButton>>,
    pub question: Json<Option<QuestionCard>>,
    pub answers: Json<Option<Vec<Answered>>>,
    pub quote_id: Option<Id<Message>>,
    pub after_id: Option<Id<Niri>>,
    /// The entry of the conversation with which its turn begins, or 0.
    pub entry: i64,
}
#[data]
pub struct KeptButton { pub info: Button, pub spaces: Vec<SpaceId> }
#[table(visible = "owner", owner = "user_id")]
pub struct ImageRow {
    pub id: Id<Image>,
    pub user_id: UserId,
    pub name: String,
    pub file: FileId,
    pub arrived: bool,
}

/// Its conversation has the same id.
#[table(visible = "owner", owner = "user_id", index = "user_id, used_at")]
pub struct NiriRow {
    pub id: Id<Niri>,
    pub user_id: UserId,
    pub name: String,
    pub task: String,
    pub reply: bool,
    /// Never changed after the start.
    pub config: Json<NiriConfig>,
    pub spaces: Json<Vec<SpaceId>>,
    pub status: String,
    pub about: Option<String>,
    pub result: Option<String>,
    pub question: Json<Option<QuestionCard>>,
    pub unread: bool,
    /// How often it was finished.
    pub done: i64,
    /// Nora stopped it, so she need not hear that it is over.
    pub quiet: bool,
    pub last: i64,
    pub seen: i64,
    /// The last entry of its conversation.
    pub entry: i64,
    pub queue: Json<Vec<Queued>>,
    pub input: i64,
    pub output: i64,
    pub created_at: i64,
    pub used_at: i64,
}
#[data]
#[derive(Default)]
#[serde(default)]
pub struct NiriConfig {
    pub instructions: String,
    pub template: Option<String>,
    pub model: String,
    pub effort: Option<Effort>,
    pub tools: Vec<String>,
    pub closed: Vec<String>,
    pub commands: bool,
    pub machine: Option<Id<WorkerRow>>,
    pub folder: String,
    pub command_seconds: u32,
    pub rounds: Option<u32>,
    pub minutes: Option<u32>,
}

/// What is in it is in `BodyRow`, with the same id.
#[table(visible = "owner", owner = "user_id", index = "user_id, changed_at")]
pub struct SurfaceRow {
    pub id: Id<Surface>,
    pub user_id: UserId,
    /// None: Nora.
    pub niri_id: Option<Id<Niri>>,
    pub title: String,
    pub summary: String,
    pub revision: i64,
    pub spaces: Json<Vec<SpaceId>>,
    pub pinned: bool,
    pub archived: bool,
    pub created_at: i64,
    pub changed_at: i64,
}
#[table(visible = "owner", owner = "user_id")]
pub struct BodyRow {
    pub id: Id<Surface>,
    pub user_id: UserId,
    pub body: Json<membrain_core::surface::Surface>,
}
/// Of a button of a message, or a control of a surface.
#[table(visible = "owner", owner = "user_id", index = "surface_id, at", index = "user_id, told")]
pub struct PressRow {
    pub id: Id<Pressed>,
    pub user_id: UserId,
    pub message_id: Option<Id<Message>>,
    pub button: u32,
    pub surface_id: Option<Id<Surface>>,
    /// Whose control it is. None: Nora.
    pub niri_id: Option<Id<Niri>>,
    /// Of the button or the action.
    pub name: String,
    /// None: it goes to the agent.
    pub tool: Option<String>,
    pub input: Json<Value>,
    pub spaces: Json<Vec<SpaceId>>,
    /// What the control was changed to, for the data of the surface.
    pub entered: Json<Option<Entered>>,
    /// Where the result goes in the data of the surface.
    pub result: Option<String>,
    pub state: String,
    pub error: Option<String>,
    pub started: bool,
    /// The agent knows of it.
    pub told: bool,
    pub at: i64,
}
/// Every command, so that an agent can look what became of it.
#[table(visible = "owner", owner = "user_id", index = "user_id, at")]
pub struct CommandRow {
    pub id: Id<dispatch_api::Job>,
    pub user_id: UserId,
    pub niri_id: Option<Id<Niri>>,
    pub command: String,
    pub at: i64,
    pub background: bool,
    /// The agent knows that it is over.
    pub told: bool,
}

/// The id is made from the user.
#[table(visible = "owner", owner = "user_id")]
pub struct PreferenceRow {
    pub id: Id<PreferenceRow>,
    pub user_id: UserId,
    pub value: Json<Preference>,
}
/// Prompts and templates.
#[table(visible = "owner", owner = "user_id", index = "user_id, kind")]
pub struct ItemRow {
    pub id: Id<ItemRow>,
    pub user_id: UserId,
    /// `prompt` or `template`. A `skill` is from before, and is moved to Decode.
    pub kind: String,
    pub name: String,
    pub revision: i64,
    pub value: Json<Value>,
}

/// Every call of a plugin and every command. Kept for 90 days.
#[table(visible = "owner", owner = "user_id", index = "user_id, at")]
pub struct CallRow {
    pub id: Id<CallRow>,
    pub user_id: UserId,
    pub at: i64,
    pub niri_id: Option<Id<Niri>>,
    pub method: String,
    /// Both cut.
    pub input: String,
    pub output: String,
    pub error: Option<String>,
    pub milliseconds: i64,
}
/// The id is made from all that is not a sum.
#[table(visible = "owner", owner = "user_id", index = "user_id, day")]
pub struct TokensRow {
    pub id: Id<TokensRow>,
    pub user_id: UserId,
    pub day: String,
    pub model: String,
    pub nora: bool,
    pub requests: i64,
    pub input: i64,
    pub cached: i64,
    pub output: i64,
}
