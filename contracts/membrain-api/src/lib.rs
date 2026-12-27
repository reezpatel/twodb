#![doc = include_str!("../README.md")]
pub use agent_api::{Answered, Chat, OpenPiece, PromptPart, QuestionCard, Queued, Status};
use decode_api::WorkerRow;
use serde_json::Value;
use twodb_contract::prelude::*;

contract!("membrain", methods = [
    Start, Watch, FindReferences,
    OpenNora, OlderMessages, Prompt, Answer, Press, Stop, SendNow, ChangeMessage, Seen, OpenSteps, GetTurn, AddImage, ImageArrived, ImageLink,
    ListNiris, GetNiri, OpenNiri, Clarify, AnswerNiri, StopNiri, SendNiriNow, ChangeNiriQueue, NiriSeen,
    ListSurfaces, OpenSurface, Act, Present,
    GetSettings, SavePreference, SavePrompt, DeletePrompt, SaveSkill, DeleteSkill, SaveTemplate, DeleteTemplate, ListMachines, ListTools, ListUsage,
], jobs = [RunAgent, RunPress, Notify]);
agent_api::runs_agents!(RunAgent);

// Only names for the ids.
#[data] pub struct Message {}
#[data] pub struct Image {}
/// A worker that Nora started. The id is also that of its conversation.
#[data] pub struct Niri {}
#[data] pub struct Surface {}
/// One press of a button or a control.
#[data] pub struct Pressed {}
#[data] pub struct SavedPrompt {}
#[data] pub struct Skill {}
#[data] pub struct Template {}

// ---- all ----

/// For the frame of the app. `zone` is used if the user has set none yet, e.g. `Asia/Kolkata`.
#[method("membrain.start", public, spaces = "none", tool = false)]
pub struct Start { pub zone: String }
impl Returns for Start { type Output = Overview; type Error = Error; }
#[data]
pub struct Overview {
    /// Nora cannot work without one.
    pub has_model: bool,
    pub nora: Status,
    /// Messages of Nora that the user has not seen.
    pub nora_unread: u32,
    pub niris_waiting: u32,
    pub niris_working: u32,
    /// Finished, and not looked at since.
    pub niris_unread: u32,
    pub surfaces: u32,
}
/// What has to be read again. Kept open by the app.
#[method("membrain.watch", public, stream, spaces = "none", tool = false)]
pub struct Watch {}
impl Streams for Watch { type Item = News; type Error = Error; }
#[data]
#[derive(Copy, Eq)]
#[serde(rename_all = "snake_case")]
pub enum News { Nora, Niris, Surfaces, Settings, /** Something may have been missed. Also the first one */ All, /** Keeps the connection open */ Still }

/// Something that a text can name, as `<@id>`.
#[data]
pub struct Reference { pub kind: ReferenceKind, pub id: String, pub name: String }
#[data]
#[derive(Copy, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ReferenceKind { Person, Niri, Surface }
/// For `@`: people of the workspace, Niris and surfaces.
#[method("membrain.references.find", public, spaces = "none", tool = false)]
pub struct FindReferences { pub text: String }
impl Returns for FindReferences { type Output = Vec<Reference>; type Error = Error; }

// ---- Nora ----

#[data]
pub struct MessageInfo {
    pub id: Id<Message>,
    /// Their order.
    pub number: i64,
    pub at: i64,
    /// Nora wrote it. Otherwise the user did.
    pub nora: bool,
    /// Simple Markdown. `<@id>` is one of `names`.
    pub text: String,
    pub names: Vec<Reference>,
    pub state: MessageState,
    pub images: Vec<ImageInfo>,
    pub buttons: Vec<Button>,
    pub question: Option<QuestionCard>,
    /// What was answered. None while it is open, empty if it was skipped.
    pub answers: Option<Vec<Answered>>,
    pub quote: Option<Quote>,
    /// The Niri whose result made Nora write this.
    pub after: Option<Reference>,
    /// There are steps behind it, see `membrain.nora.steps`.
    pub steps: bool,
}
#[data]
#[derive(Copy, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MessageState {
    /// Nora has not begun with it.
    Waiting,
    /// For one of the user: Nora has it. Those of Nora are always so.
    Taken,
    /// The user took it back.
    Removed,
    /// Nora could not go on. `text` says why.
    Failed,
}
#[data]
pub struct Quote { pub id: Id<Message>, pub nora: bool, /** The beginning, without Markdown */ pub text: String }
#[data]
pub struct ImageInfo { pub id: Id<Image>, pub name: String }
#[data]
pub struct Button { pub text: String, pub does: Does, pub state: PressState, /** Why it did not work */ pub error: Option<String> }
#[data]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Does {
    /// Its text becomes a message of the user.
    Reply { text: String },
    Open { address: String },
    OpenNiri { niri: Id<Niri> },
    OpenSurface { surface: Id<Surface> },
    /// Calls a method of a plugin, without a model.
    Call { tool: String, input: Json<Value> },
}
#[data]
#[derive(Copy, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum PressState {
    #[default]
    Ready,
    Working,
    Done,
    Failed,
    /// The server was stopped in the middle. It is not done again.
    Unknown,
}

#[data]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum NoraPiece {
    /// New or changed ones, in the order of their changes. `at`: give it as `after` to go on from here.
    Messages { messages: Vec<MessageInfo>, at: i64 },
    /// What Nora does now, in a few words while she works. `older`: there are messages before the first one that was sent.
    Now { status: Status, about: Option<String>, older: bool },
    /// Too much has changed since `after`. Forget all messages; they come again.
    Again,
    Still,
}
/// The conversation: with `after` 0 the newest messages, otherwise what has changed since then. Then what comes.
#[method("membrain.nora.open", public, stream, spaces = "none", tool = false)]
pub struct OpenNora { pub after: i64, pub most: u32 }
impl Streams for OpenNora { type Item = NoraPiece; type Error = Error; }
/// Those before the number `before`, the newest last.
#[method("membrain.nora.messages", public, spaces = "none", tool = false)]
pub struct OlderMessages { pub before: i64, pub most: u32 }
impl Returns for OlderMessages { type Output = OlderPage; type Error = Error; }
#[data]
pub struct OlderPage { pub messages: Vec<MessageInfo>, pub older: bool }

/// A message to Nora. If she works, it waits. She works in the spaces that are selected now.
#[method("membrain.nora.prompt", public, spaces = "none", tool = false)]
pub struct Prompt {
    /// Made by the app. Sent twice, it counts once.
    pub id: Id<Message>,
    pub text: String,
    pub images: Vec<Id<Image>>,
    pub quote: Option<Id<Message>>,
}
impl Returns for Prompt { type Output = (); type Error = Error; }
/// Answers the questions in a message. Those left out are skipped. The first answer counts.
#[method("membrain.nora.answer", public, spaces = "none", tool = false)]
pub struct Answer { pub message: Id<Message>, pub answers: Vec<Answered> }
impl Returns for Answer { type Output = (); type Error = Error; }
/// Presses a button of a message. What it does was saved with the message.
#[method("membrain.nora.press", public, spaces = "none", tool = false)]
pub struct Press { /** Made by the app */ pub id: Id<Pressed>, pub message: Id<Message>, /** Its place, from 0 */ pub button: u32 }
impl Returns for Press { type Output = (); type Error = Error; }
/// Messages that wait stay, but are not begun by themselves.
#[method("membrain.nora.stop", public, spaces = "none", tool = false)]
pub struct Stop {}
impl Returns for Stop { type Output = (); type Error = Error; }
/// Interrupts Nora, and she begins with what waits.
#[method("membrain.nora.send_now", public, spaces = "none", tool = false)]
pub struct SendNow {}
impl Returns for SendNow { type Output = (); type Error = Error; }
/// Changes a message that still waits, or takes it back if `text` is none.
#[method("membrain.nora.change_message", public, spaces = "none", tool = false)]
pub struct ChangeMessage { pub id: Id<Message>, pub text: Option<String> }
impl Returns for ChangeMessage { type Output = (); type Error = Error; }
/// The user saw the messages up to this number.
#[method("membrain.nora.seen", public, spaces = "none", tool = false)]
pub struct Seen { pub number: i64 }
impl Returns for Seen { type Output = (); type Error = Error; }
/// Everything that Nora did for a message: thoughts, calls and results. Without a message, what she does now. It ends with that turn.
#[method("membrain.nora.steps", public, stream, spaces = "none", tool = false)]
pub struct OpenSteps { pub message: Option<Id<Message>> }
impl Streams for OpenSteps { type Item = OpenPiece; type Error = Error; }
/// The numbers of the same turn.
#[method("membrain.nora.turn", public, spaces = "none", tool = false)]
pub struct GetTurn { pub message: Option<Id<Message>> }
impl Returns for GetTurn { type Output = TurnInfo; type Error = Error; }
#[data]
pub struct TurnInfo {
    pub model: String,
    pub began: i64,
    pub ended: Option<i64>,
    /// How often the model was asked.
    pub rounds: u32,
    pub calls: u32,
    /// Tokens, with those that were cached.
    pub input: u64,
    pub cached: u64,
    pub output: u64,
}
/// Where to send an image before the message that has it. At most 20 MB.
#[method("membrain.image.add", public, spaces = "none", tool = false)]
pub struct AddImage { pub id: Id<Image>, pub name: String, pub kind: String, pub size: u64 }
impl Returns for AddImage { type Output = UploadLink; type Error = Error; }
/// It was sent. Now it can be used.
#[method("membrain.image.arrived", public, spaces = "none", tool = false)]
pub struct ImageArrived { pub id: Id<Image> }
impl Returns for ImageArrived { type Output = (); type Error = Error; }
/// An address that works for five minutes.
#[method("membrain.image.link", public, spaces = "none", tool = false)]
pub struct ImageLink { pub id: Id<Image>, /** At most 320 pixels wide and high */ pub small: bool }
impl Returns for ImageLink { type Output = String; type Error = Error; }

// ---- Niris ----

#[data]
pub struct NiriInfo {
    pub id: Id<Niri>,
    pub name: String,
    pub task: String,
    /// Nora waits for the result. Otherwise it only works.
    pub reply: bool,
    pub template: Option<String>,
    pub model: String,
    pub status: Status,
    /// What it does now, asks, or why it failed.
    pub about: Option<String>,
    pub result: Option<String>,
    pub created: i64,
    pub used: i64,
    pub last: u64,
    pub seen: u64,
    pub queue: Vec<Queued>,
    pub unread: bool,
    /// Finished, and nothing has happened for 14 days. A message brings it back.
    pub archived: bool,
}
#[data]
#[derive(Copy, Eq)]
#[serde(rename_all = "snake_case")]
pub enum NiriShow { Current, Archived }
/// Those that wait and work first, then the last used.
#[method("membrain.niri.list", public, spaces = "none", tool = false)]
pub struct ListNiris { pub show: NiriShow, /** In the name or the task */ pub search: String, pub most: u32 }
impl Returns for ListNiris { type Output = NiriPage; type Error = Error; }
#[data]
pub struct NiriPage { pub niris: Vec<NiriInfo>, pub more: bool }
/// One Niri with everything it was started with.
#[method("membrain.niri.get", public, spaces = "none", tool = false)]
pub struct GetNiri { pub niri: Id<Niri> }
impl Returns for GetNiri { type Output = NiriDetails; type Error = Error; }
#[data]
pub struct NiriDetails {
    pub info: NiriInfo,
    pub spaces: Vec<String>,
    /// Empty: all that Nora has.
    pub tools: Vec<String>,
    /// Where its commands run.
    pub machine: Option<String>,
    pub folder: String,
    pub instructions: String,
    pub surfaces: Vec<Reference>,
    pub input: u64,
    pub output: u64,
}
/// Everything in the log after `after`, then what comes. At most `most` old ones, the newest.
#[method("membrain.niri.open", public, stream, spaces = "none", tool = false)]
pub struct OpenNiri { pub niri: Id<Niri>, pub after: u64, pub most: Option<u32> }
impl Streams for OpenNiri { type Item = OpenPiece; type Error = Error; }
/// A message to it. If it is finished, it goes on with it.
#[method("membrain.niri.clarify", public, spaces = "none", tool = false)]
pub struct Clarify { pub niri: Id<Niri>, /** Made by the app */ pub message: String, pub parts: Vec<PromptPart> }
impl Returns for Clarify { type Output = (); type Error = Error; }
/// Answers its question. The first answer counts.
#[method("membrain.niri.answer", public, spaces = "none", tool = false)]
pub struct AnswerNiri { pub niri: Id<Niri>, pub question: String, pub answers: Vec<Answered> }
impl Returns for AnswerNiri { type Output = (); type Error = Error; }
/// Stops it. A message lets it go on.
#[method("membrain.niri.stop", public, spaces = "none", tool = false)]
pub struct StopNiri { pub niri: Id<Niri> }
impl Returns for StopNiri { type Output = (); type Error = Error; }
/// Interrupts it, and it begins with what waits.
#[method("membrain.niri.send_now", public, spaces = "none", tool = false)]
pub struct SendNiriNow { pub niri: Id<Niri> }
impl Returns for SendNiriNow { type Output = (); type Error = Error; }
/// Replaces a message that waits, or removes it if there are no parts.
#[method("membrain.niri.change_queue", public, spaces = "none", tool = false)]
pub struct ChangeNiriQueue { pub niri: Id<Niri>, pub message: String, pub parts: Vec<PromptPart> }
impl Returns for ChangeNiriQueue { type Output = (); type Error = Error; }
/// The user saw its log up to this number.
#[method("membrain.niri.seen", public, spaces = "none", tool = false)]
pub struct NiriSeen { pub niri: Id<Niri>, pub n: u64 }
impl Returns for NiriSeen { type Output = (); type Error = Error; }

// ---- Glance ----

#[data]
pub struct SurfaceInfo {
    pub id: Id<Surface>,
    pub title: String,
    pub summary: String,
    /// The Niri that made it. None: Nora.
    pub niri: Option<Reference>,
    pub revision: i64,
    pub pinned: bool,
    pub archived: bool,
    pub created: i64,
    pub changed: i64,
}
#[data]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SurfaceOwner { All, Nora, Niri { niri: Id<Niri> } }
/// Pinned ones first, then the last changed.
#[method("membrain.glance.list", public, spaces = "none", tool = false)]
pub struct ListSurfaces { pub owner: SurfaceOwner, pub search: String, pub archived: bool, pub most: u32 }
impl Returns for ListSurfaces { type Output = SurfacePage; type Error = Error; }
#[data]
pub struct SurfacePage { pub surfaces: Vec<SurfaceInfo>, pub more: bool }
/// All of one surface, and again after each change. It ends if the surface is deleted.
#[method("membrain.glance.open", public, stream, spaces = "none", tool = false)]
pub struct OpenSurface { pub surface: Id<Surface> }
impl Streams for OpenSurface { type Item = SurfacePiece; type Error = Error; }
#[data]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SurfacePiece {
    Surface {
        info: SurfaceInfo,
        /// A2UI components. `root` is the first one.
        components: Json<Value>,
        data: Json<Value>,
        /// What was pressed lately.
        presses: Vec<PressInfo>,
    },
    Still,
}
#[data]
pub struct PressInfo {
    pub id: Id<Pressed>,
    /// Of the action.
    pub name: String,
    pub state: PressState,
    pub error: Option<String>,
    /// It went to whoever made the surface, and not to a plugin.
    pub agent: bool,
    pub at: i64,
}
/// Somebody used a control. What it does was saved with the surface; the values are only for its places.
#[method("membrain.glance.act", public, spaces = "none", tool = false)]
pub struct Act {
    /// Made by the app.
    pub id: Id<Pressed>,
    pub surface: Id<Surface>,
    pub name: String,
    pub context: Json<Value>,
    /// What a box or a choice was changed to. It stays so if it worked.
    pub entered: Option<Entered>,
}
impl Returns for Act { type Output = (); type Error = Error; }
/// A value in the data of a surface.
#[data]
pub struct Entered { /** Like `/tickets/0/done` */ pub path: String, pub value: Json<Value> }
/// Only for the list of the user. None leaves it as it is.
#[method("membrain.glance.present", public, spaces = "none", tool = false)]
pub struct Present { pub surface: Id<Surface>, pub pinned: Option<bool>, pub archived: Option<bool> }
impl Returns for Present { type Output = (); type Error = Error; }

// ---- settings ----

/// Each has a `revision`. Saving an old one gives `membrain.changed`.
#[method("membrain.settings.get", public, spaces = "none", tool = false)]
pub struct GetSettings {}
impl Returns for GetSettings { type Output = Settings; type Error = Error; }
#[data]
pub struct Settings {
    pub preference: Preference,
    pub prompts: Vec<PromptInfo>,
    pub skills: Vec<SkillInfo>,
    pub templates: Vec<TemplateInfo>,
    pub models: Vec<ModelChoice>,
}
#[data]
pub struct ModelChoice { /** `<connection>/<model>` */ pub id: String, pub name: String, pub thinks: bool }
#[data]
#[derive(Copy, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Effort { Off, Low, Medium, High, Max }
#[data]
#[derive(Default)]
#[serde(default)]
pub struct Preference {
    pub revision: i64,
    /// What Nora always knows, in addition to what is built in.
    pub instructions: String,
    /// `<connection>/<model>`, or empty.
    pub model: String,
    pub effort: Option<Effort>,
    /// Methods, or whole plugins as `tacktick.*`, that the agents must not use.
    pub closed_tools: Vec<String>,
    /// Commands of the agents run there.
    pub machine: Option<Id<WorkerRow>>,
    /// On that machine, made if it is missing. `~/` is the home folder.
    pub folder: String,
    pub commands: bool,
    /// How many seconds a command may take if the agent says nothing. At most 600.
    pub command_seconds: u32,
    /// Like `Asia/Kolkata`.
    pub zone: String,
    /// Empty: that of the user's messages.
    pub language: String,
    pub notify_waiting: bool,
    pub notify_done: bool,
    pub notify_failed: bool,
}
/// Settings of Nora, and what new Niris begin with.
#[method("membrain.preference.save", public, spaces = "none", tool = false)]
pub struct SavePreference { pub preference: Preference }
impl Returns for SavePreference { type Output = Preference; type Error = Error; }

/// `/name some words` sends `text`, with `$ARGUMENTS` replaced by the words, and `$1`, `$2`, .. by single ones.
#[data]
pub struct PromptInfo { pub id: Id<SavedPrompt>, pub revision: i64, pub name: String, pub description: String, pub text: String }
/// With revision 0, it is new.
#[method("membrain.prompt.save", public, spaces = "none", tool = false)]
pub struct SavePrompt { pub prompt: PromptInfo }
impl Returns for SavePrompt { type Output = PromptInfo; type Error = Error; }
/// Nothing happens if it is gone already.
#[method("membrain.prompt.delete", public, spaces = "none", tool = false)]
pub struct DeletePrompt { pub id: Id<SavedPrompt> }
impl Returns for DeletePrompt { type Output = (); type Error = Error; }

/// Instructions that an agent reads when it needs them.
#[data]
pub struct SkillInfo {
    pub id: Id<Skill>,
    pub revision: i64,
    pub name: String,
    /// When to use it. The agents always see this.
    pub description: String,
    pub text: String,
    pub files: Vec<SkillFile>,
    pub enabled: bool,
}
#[data]
pub struct SkillFile { /** Like `examples/mail.md` */ pub path: String, pub text: String }
/// With revision 0, it is new.
#[method("membrain.skill.save", public, spaces = "none", tool = false)]
pub struct SaveSkill { pub skill: SkillInfo }
impl Returns for SaveSkill { type Output = SkillInfo; type Error = Error; }
/// Nothing happens if it is gone already.
#[method("membrain.skill.delete", public, spaces = "none", tool = false)]
pub struct DeleteSkill { pub id: Id<Skill> }
impl Returns for DeleteSkill { type Output = (); type Error = Error; }

/// A recipe for Niris. Those that are started keep the one they began with.
#[data]
pub struct TemplateInfo {
    pub id: Id<Template>,
    pub revision: i64,
    pub name: String,
    /// When Nora should use it.
    pub description: String,
    pub instructions: String,
    /// Empty: that of Nora.
    pub model: String,
    pub effort: Option<Effort>,
    /// Only these methods, or whole plugins as `tacktick.*`. Empty: all that Nora has.
    pub tools: Vec<String>,
    pub commands: bool,
    /// How often its model is asked for one task, at most 100.
    pub rounds: Option<u32>,
    pub minutes: Option<u32>,
    pub enabled: bool,
}
/// With revision 0, it is new.
#[method("membrain.template.save", public, spaces = "none", tool = false)]
pub struct SaveTemplate { pub template: TemplateInfo }
impl Returns for SaveTemplate { type Output = TemplateInfo; type Error = Error; }
/// Nothing happens if it is gone already.
#[method("membrain.template.delete", public, spaces = "none", tool = false)]
pub struct DeleteTemplate { pub id: Id<Template> }
impl Returns for DeleteTemplate { type Output = (); type Error = Error; }

#[data]
pub struct MachineInfo {
    pub id: Id<WorkerRow>,
    pub name: String,
    pub system: String,
    pub online: bool,
    /// False: its owner has switched them off.
    pub commands: bool,
    /// False: somebody else owns it, who can read the commands and what they write.
    pub mine: bool,
    pub owner: String,
}
/// The machines of the workspace.
#[method("membrain.machine.list", public, spaces = "none", tool = false)]
pub struct ListMachines {}
impl Returns for ListMachines { type Output = Vec<MachineInfo>; type Error = Error; }

#[data]
pub struct ToolInfo { pub name: String, pub about: String, /** It changes nothing */ pub reads: bool }
/// All methods of plugins that agents can use, also those that the user has closed.
#[method("membrain.tools.list", public, spaces = "none", tool = false)]
pub struct ListTools {}
impl Returns for ListTools { type Output = Vec<ToolInfo>; type Error = Error; }

/// Of the last `days` days, at most 90.
#[method("membrain.usage.list", public, spaces = "none", tool = false)]
pub struct ListUsage { pub days: u32 }
impl Returns for ListUsage { type Output = Usage; type Error = Error; }
#[data]
pub struct Usage { pub tokens: Vec<TokensUsed>, /** The last ones, at most 200 */ pub calls: Vec<CallInfo> }
#[data]
pub struct TokensUsed {
    /// Like `2026-12-27`, in the time zone of the user.
    pub day: String,
    pub model: String,
    /// Otherwise by Niris.
    pub nora: bool,
    pub requests: i64,
    pub input: i64,
    pub cached: i64,
    pub output: i64,
}
#[data]
pub struct CallInfo {
    pub at: i64,
    /// The Niri that made it. None: Nora, or a control that the user pressed.
    pub niri: Option<Reference>,
    /// Of a plugin, or `command`.
    pub method: String,
    pub error: Option<String>,
    pub milliseconds: i64,
}

// ---- jobs ----

/// Lets Nora or a Niri work until it is done, asks something, or a part of the work is over.
#[job("membrain.agent.run", agent, retry = 5, minutes = 30)]
pub struct RunAgent { pub chat: Id<Chat> }
/// Does what a button or a control is for.
#[job("membrain.press.run", agent, retry = 3, minutes = 6)]
pub struct RunPress { pub id: Id<Pressed> }
/// A notice for devices where the app is closed.
#[job("membrain.notify", retry = 2)]
pub struct Notify { pub user: UserId, pub title: String, pub body: String, /** Where a press on it leads */ pub page: String }
