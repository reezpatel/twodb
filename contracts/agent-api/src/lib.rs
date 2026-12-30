#![doc = include_str!("../README.md")]
use twodb_contract::{Job, Method, StreamMethod, prelude::*};
pub use worker_api::{
    Answered, ChoiceInfo, CommandInfo, ContextUse, Found, FoundFile, LogEntry, LogItem, OpenPiece, PlanStep, PromptPart, QuestionCard, QuestionField, Queued, Sender, Status, ToolCall, ToolContent, ToolState,
};

/// Only a name for the ids.
#[data]
pub struct Chat {}

#[data]
pub struct ChatInfo {
    pub id: Id<Chat>,
    pub title: String,
    pub status: Status,
    /// What it does now, the question, or why it failed.
    pub about: Option<String>,
    pub created: i64,
    pub used: i64,
    /// The last number in the log.
    pub last: u64,
    /// The last number that the user saw, on any device.
    pub seen: u64,
    /// Messages that wait until the agent is free.
    pub queue: Vec<Queued>,
    pub context: Option<ContextUse>,
}

/// A plugin whose agents have conversations. One that lets apps make chats themselves uses `chat_contract!`. Another has its own methods and only names
/// its job:
///
/// ```ignore
/// #[job("example.run", agent, retry = 5, minutes = 30)]
/// pub struct RunAgent { pub chat: Id<Chat> }
/// agent_api::runs_agents!(RunAgent);
/// ```
pub trait RunsAgents: twodb_contract::ContractInfo {
    type Run: Job<Contract = Self> + From<Id<Chat>> + Into<Id<Chat>>;
    /// A chat is not only its owner's. Then the plugin has methods of its own, and each of them checks who may use the chat.
    const SHARED: bool = false;
}
#[macro_export]
macro_rules! runs_agents {
    ($job:ident) => { $crate::runs_agents!($job, shared = false); };
    ($job:ident, shared = $shared:literal) => {
        impl $crate::RunsAgents for Contract {
            type Run = $job;
            const SHARED: bool = $shared;
        }
        impl From<::twodb_contract::Id<$crate::Chat>> for $job {
            fn from(chat: ::twodb_contract::Id<$crate::Chat>) -> Self { $job { chat } }
        }
        impl From<$job> for ::twodb_contract::Id<$crate::Chat> {
            fn from(j: $job) -> Self { j.chat }
        }
    };
}

/// Implemented by `chat_contract!`: which method is which.
pub trait Chats: RunsAgents {
    type List: Method<Contract = Self, Output = Vec<ChatInfo>, Error = Error>;
    type Watch: StreamMethod<Contract = Self, Item = Vec<ChatInfo>, Error = Error>;
    type Create: Method<Contract = Self, Output = ChatInfo, Error = Error> + Into<Id<Chat>>;
    type Open: StreamMethod<Contract = Self, Item = OpenPiece, Error = Error> + Into<(Id<Chat>, u64, Option<u32>)>;
    type Prompt: Method<Contract = Self, Output = ChatInfo, Error = Error> + Into<(Id<Chat>, Queued)>;
    type Answer: Method<Contract = Self, Output = (), Error = Error> + Into<(Id<Chat>, String, Vec<Answered>)>;
    type Stop: Method<Contract = Self, Output = (), Error = Error> + Into<Id<Chat>>;
    type SendNow: Method<Contract = Self, Output = (), Error = Error> + Into<Id<Chat>>;
    type ChangeQueue: Method<Contract = Self, Output = (), Error = Error> + Into<(Id<Chat>, Queued)>;
    type Seen: Method<Contract = Self, Output = (), Error = Error> + Into<(Id<Chat>, u64)>;
    type Rename: Method<Contract = Self, Output = (), Error = Error> + Into<(Id<Chat>, String)>;
    type Delete: Method<Contract = Self, Output = (), Error = Error> + Into<Id<Chat>>;
    type Commands: Method<Contract = Self, Output = Vec<CommandInfo>, Error = Error>;
    type Find: Method<Contract = Self, Output = Found, Error = Error> + Into<String>;
}

/// `contract!` with the methods of a chat. See the start of this page.
#[macro_export]
macro_rules! chat_contract {
    ($id:literal $(, methods = [$($method:ty),* $(,)?])? $(, jobs = [$($job:ty),* $(,)?])? $(, events = [$($event:ty),* $(,)?])? $(, tables = [$($table:ty),* $(,)?])? $(,)?) => {
        ::twodb_contract::contract!(
            $id,
            methods = [
                ListChats, WatchChats, CreateChat, OpenChat, PromptChat, AnswerChat, StopChat, SendChatNow, ChangeChatQueue, ChatSeen, RenameChat, DeleteChat, ChatCommands, FindForChat
                $(, $($method),*)?
            ],
            jobs = [RunChat $(, $($job),*)?],
            events = [$($($event),*)?],
            tables = [$($($table),*)?],
        );
        impl $crate::Chats for Contract {
            type List = ListChats;
            type Watch = WatchChats;
            type Create = CreateChat;
            type Open = OpenChat;
            type Prompt = PromptChat;
            type Answer = AnswerChat;
            type Stop = StopChat;
            type SendNow = SendChatNow;
            type ChangeQueue = ChangeChatQueue;
            type Seen = ChatSeen;
            type Rename = RenameChat;
            type Delete = DeleteChat;
            type Commands = ChatCommands;
            type Find = FindForChat;
        }
        $crate::runs_agents!(RunChat);

        /// The chats of this user, the last used first, at most 200.
        #[::twodb_contract::method(concat!($id, ".chat.list"), public, spaces = "none", tool = false)]
        pub struct ListChats {}
        /// All of them, and again after each change.
        #[::twodb_contract::method(concat!($id, ".chat.watch"), public, stream, spaces = "none", tool = false)]
        pub struct WatchChats {}
        impl ::twodb_contract::Streams for WatchChats {
            type Item = Vec<$crate::ChatInfo>;
            type Error = ::twodb_contract::Error;
        }
        /// The id is made by the app: sent twice, it is one chat.
        #[::twodb_contract::method(concat!($id, ".chat.create"), public, spaces = "none", tool = false)]
        pub struct CreateChat { pub id: ::twodb_contract::Id<$crate::Chat> }
        /// Everything in the log after `after`, then what comes. At most `most` old ones, the newest.
        #[::twodb_contract::method(concat!($id, ".chat.open"), public, stream, spaces = "none", tool = false)]
        pub struct OpenChat {
            pub id: ::twodb_contract::Id<$crate::Chat>,
            #[serde(default)]
            pub after: u64,
            pub most: Option<u32>,
        }
        impl ::twodb_contract::Streams for OpenChat {
            type Item = $crate::OpenPiece;
            type Error = ::twodb_contract::Error;
        }
        /// Waits in the queue if the agent works. `message` is made by the app: sent twice, it counts once.
        #[::twodb_contract::method(concat!($id, ".chat.prompt"), public, tool = false)]
        pub struct PromptChat { pub id: ::twodb_contract::Id<$crate::Chat>, pub message: String, pub parts: Vec<$crate::PromptPart> }
        /// The first answer counts; later ones get `chat.question_over`. Fields left out are skipped.
        #[::twodb_contract::method(concat!($id, ".chat.answer"), public, tool = false)]
        pub struct AnswerChat { pub id: ::twodb_contract::Id<$crate::Chat>, pub question: String, pub answers: Vec<$crate::Answered> }
        /// Waiting messages stay, but are not sent by themselves.
        #[::twodb_contract::method(concat!($id, ".chat.stop"), public, tool = false)]
        pub struct StopChat { pub id: ::twodb_contract::Id<$crate::Chat> }
        /// Interrupts the agent and sends what waits.
        #[::twodb_contract::method(concat!($id, ".chat.send_now"), public, tool = false)]
        pub struct SendChatNow { pub id: ::twodb_contract::Id<$crate::Chat> }
        /// Replaces a waiting message, or removes it if there are no parts.
        #[::twodb_contract::method(concat!($id, ".chat.change_queue"), public, spaces = "none", tool = false)]
        pub struct ChangeChatQueue { pub id: ::twodb_contract::Id<$crate::Chat>, pub message: String, pub parts: Vec<$crate::PromptPart> }
        /// The user saw the log up to this number.
        #[::twodb_contract::method(concat!($id, ".chat.seen"), public, spaces = "none", tool = false)]
        pub struct ChatSeen { pub id: ::twodb_contract::Id<$crate::Chat>, pub n: u64 }
        /// Gives a chat another title.
        #[::twodb_contract::method(concat!($id, ".chat.rename"), public, spaces = "none", tool = false)]
        pub struct RenameChat { pub id: ::twodb_contract::Id<$crate::Chat>, pub title: String }
        /// Also stops the agent.
        #[::twodb_contract::method(concat!($id, ".chat.delete"), public, spaces = "none", tool = false)]
        pub struct DeleteChat { pub id: ::twodb_contract::Id<$crate::Chat> }
        /// For `/`.
        #[::twodb_contract::method(concat!($id, ".chat.commands"), public, tool = false)]
        pub struct ChatCommands {}
        /// For `@`: things of this plugin.
        #[::twodb_contract::method(concat!($id, ".chat.find"), public, tool = false)]
        pub struct FindForChat { pub text: String }
        /// Lets the agent work until it is done, asks something, or a part of the work is over.
        #[::twodb_contract::job(concat!($id, ".chat.run"), agent, retry = 5, minutes = 30)]
        pub struct RunChat { pub chat: ::twodb_contract::Id<$crate::Chat> }

        $crate::__chat! {
            returns ListChats => Vec<$crate::ChatInfo>, CreateChat => $crate::ChatInfo, PromptChat => $crate::ChatInfo, AnswerChat => (), StopChat => (), SendChatNow => (), ChangeChatQueue => (),
                ChatSeen => (), RenameChat => (), DeleteChat => (), ChatCommands => Vec<$crate::CommandInfo>, FindForChat => $crate::Found;
            into CreateChat => ::twodb_contract::Id<$crate::Chat> = |q| q.id;
            into OpenChat => (::twodb_contract::Id<$crate::Chat>, u64, Option<u32>) = |q| (q.id, q.after, q.most);
            into PromptChat => (::twodb_contract::Id<$crate::Chat>, $crate::Queued) = |q| (q.id, $crate::Queued { id: q.message, parts: q.parts });
            into AnswerChat => (::twodb_contract::Id<$crate::Chat>, String, Vec<$crate::Answered>) = |q| (q.id, q.question, q.answers);
            into StopChat => ::twodb_contract::Id<$crate::Chat> = |q| q.id;
            into SendChatNow => ::twodb_contract::Id<$crate::Chat> = |q| q.id;
            into ChangeChatQueue => (::twodb_contract::Id<$crate::Chat>, $crate::Queued) = |q| (q.id, $crate::Queued { id: q.message, parts: q.parts });
            into ChatSeen => (::twodb_contract::Id<$crate::Chat>, u64) = |q| (q.id, q.n);
            into RenameChat => (::twodb_contract::Id<$crate::Chat>, String) = |q| (q.id, q.title);
            into DeleteChat => ::twodb_contract::Id<$crate::Chat> = |q| q.id;
            into FindForChat => String = |q| q.text;
        }
    };
}
#[doc(hidden)]
#[macro_export]
macro_rules! __chat {
    (returns $($m:ty => $out:ty),*; $(into $from:ty => $to:ty = |$q:ident| $e:expr;)*) => {
        $(impl ::twodb_contract::Returns for $m {
            type Output = $out;
            type Error = ::twodb_contract::Error;
        })*
        $(impl From<$from> for $to {
            fn from($q: $from) -> $to { $e }
        })*
    };
}
