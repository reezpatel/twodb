use crate::{ContractError, MethodSchemas, TableInfo};
use schemars::{JsonSchema, SchemaGenerator};
use serde::{Serialize, de::DeserializeOwned};

/// Implemented by `contract!`.
pub trait ContractInfo: 'static {
    /// The id of the plugin.
    const ID: &'static str;
    const VERSION: &'static str;
    const METHODS: &'static [MethodInfo];
    const JOBS: &'static [&'static str];
    /// The synced tables.
    const TABLES: &'static [fn() -> TableInfo];
}

/// What a method gives back.
pub trait Returns {
    type Output: Serialize + DeserializeOwned + JsonSchema + Send + 'static;
    type Error: ContractError;
}

/// What a method with `stream` gives back, piece by piece.
pub trait Streams {
    type Item: Serialize + DeserializeOwned + JsonSchema + Send + 'static;
    type Error: ContractError;
}

/// Implemented by `#[method]`. The struct itself is the request.
#[diagnostic::on_unimplemented(message = "`{Self}` does not give back one result", note = "a method with `stream` is registered with r.stream(..) and called with cx.stream(..)")]
pub trait Method: Request + Returns {}
/// Implemented by `#[method(.., stream)]`.
#[diagnostic::on_unimplemented(message = "`{Self}` does not stream", note = "add `stream`: #[method(\"..\", stream)]")]
pub trait StreamMethod: Request + Streams {}

/// The settings of a method.
pub trait Request: Serialize + DeserializeOwned + Send + 'static {
    type Contract: ContractInfo;
    const NAME: &'static str;
    /// Apps, scripts and API keys can call it. Other plugins always can.
    const PUBLIC: bool;
    /// Work without a user, such as a scheduled job, may call it.
    const ALLOW_SYSTEM: bool;
    /// Only a person may call it, not a script, job or AI.
    const INTERACTIVE: bool;
    const STREAM: bool;
    const ONLY: Option<Only>;
    /// `None`: as in the plugin's manifest.
    const SPACES: Option<Spaces>;
    const TOOL: ToolUse = ToolUse::Changes;
    /// `input` for what is sent to the server, `output` for what comes back.
    #[doc(hidden)]
    fn schemas(input: &mut SchemaGenerator, output: &mut SchemaGenerator) -> MethodSchemas;
}

/// What an AI may do with a public method. See `Cx::as_agent`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ToolUse {
    /// It cannot call it.
    Closed,
    /// It changes nothing.
    Reads,
    /// Also if nothing is said about it.
    Changes,
}

/// Who may call a method, other than every member. It must always be the person themselves.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Only {
    WorkspaceOwner,
    /// Also needs a sign-in that is not older than 10 minutes.
    SuperAdmin,
}

/// How many spaces the user must have selected.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Spaces {
    /// Spaces are ignored.
    None,
    Single,
    /// One or more.
    Multi,
}

#[derive(Debug, Clone, Copy)]
pub struct MethodInfo {
    pub name: &'static str,
    pub public: bool,
    pub allow_system: bool,
    pub interactive: bool,
    /// It gives back pieces.
    pub stream: bool,
    pub only: Option<Only>,
    pub spaces: Option<Spaces>,
    pub tool: ToolUse,
    #[doc(hidden)]
    pub schemas: fn(&mut SchemaGenerator, &mut SchemaGenerator) -> MethodSchemas,
}

impl MethodInfo {
    pub const fn of<M: Request>() -> Self {
        MethodInfo { name: M::NAME, public: M::PUBLIC, allow_system: M::ALLOW_SYSTEM, interactive: M::INTERACTIVE, stream: M::STREAM, only: M::ONLY, spaces: M::SPACES, tool: M::TOOL, schemas: M::schemas }
    }
}

/// The methods named in `contract!`.
#[diagnostic::on_unimplemented(message = "`{Self}` is not listed in `contract!`", note = "add it: contract!(\"..\", methods = [{Self}, ..])")]
pub trait Listed {}
#[doc(hidden)]
pub const fn listed<T: Listed>() {}

/// Stops the build if something has the name of another plugin.
#[doc(hidden)]
pub const fn check_name(name: &str, contract: &str) {
    let (name, contract) = (name.as_bytes(), contract.as_bytes());
    let mut i = 0;
    while i < contract.len() {
        assert!(i < name.len() && name[i] == contract[i], "the name must start with the id given to contract!, e.g. \"example.create\"");
        i += 1;
    }
    assert!(i < name.len() && name[i] == b'.', "the name must start with the id given to contract!, e.g. \"example.create\"");
}

/// Names the contract and lists what is in it, in this order. Leave out what there is none of. Use it
/// once, at the top of the crate:
/// `contract!("example", methods = [CreateItem], jobs = [IndexItem], events = [ItemCreated], tables = [ItemRow]);`
///
/// It creates a type `Contract`. The other macros need it, so other files of the crate start with
/// `use crate::Contract;`.
#[macro_export]
macro_rules! contract {
    ($id:literal $(, methods = [$($method:ty),* $(,)?])? $(, jobs = [$($job:ty),* $(,)?])? $(, events = [$($event:ty),* $(,)?])? $(, tables = [$($table:ty),* $(,)?])? $(,)?) => {
        /// Stands for this contract, e.g. where a plugin declares what it requires.
        #[derive(Debug)]
        pub struct Contract;
        impl $crate::ContractInfo for Contract {
            const ID: &'static str = $id;
            const VERSION: &'static str = env!("CARGO_PKG_VERSION");
            const METHODS: &'static [$crate::MethodInfo] = &[$($($crate::MethodInfo::of::<$method>()),*)?];
            const JOBS: &'static [&'static str] = &[$($(<$job as $crate::Job>::NAME),*)?];
            const TABLES: &'static [fn() -> $crate::TableInfo] = &[$($($crate::synced::<$table>()),*)?];
        }
        $($(impl $crate::Listed for $method {})*)?
        $($(impl $crate::ListedJob for $job {})*)?
        $($(impl $crate::ListedEvent for $event {})*)?
        $($(impl $crate::ListedTable for $table {})*)?
    };
}
