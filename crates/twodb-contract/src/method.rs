use crate::{ContractError, TableInfo};
use serde::{Serialize, de::DeserializeOwned};

/// Implemented by `contract!`.
pub trait ContractInfo: 'static {
    /// The id of the plugin.
    const ID: &'static str;
    const VERSION: &'static str;
    const METHODS: &'static [MethodInfo];
    /// The synced tables.
    const TABLES: &'static [fn() -> TableInfo];
}

/// What a method gives back.
pub trait Returns {
    type Output: Serialize + DeserializeOwned + Send + 'static;
    type Error: ContractError;
}

/// Implemented by `#[method]`. The struct itself is the request.
pub trait Method: Returns + Serialize + DeserializeOwned + Send + 'static {
    type Contract: ContractInfo;
    const NAME: &'static str;
    /// Apps, scripts and API keys can call it. Other plugins always can.
    const PUBLIC: bool;
    /// Work without a user, such as a scheduled job, may call it.
    const ALLOW_SYSTEM: bool;
    /// `None`: as in the plugin's manifest.
    const SPACES: Option<Spaces>;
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
    pub spaces: Option<Spaces>,
}

impl MethodInfo {
    pub const fn of<M: Method>() -> Self {
        MethodInfo { name: M::NAME, public: M::PUBLIC, allow_system: M::ALLOW_SYSTEM, spaces: M::SPACES }
    }
}

/// The methods named in `contract!`.
#[diagnostic::on_unimplemented(message = "`{Self}` is not listed in `contract!`", note = "add it: contract!(\"..\", methods = [{Self}, ..])")]
pub trait Listed {}
#[doc(hidden)]
pub const fn listed<T: Listed>() {}

/// Stops the build if a method has the name of another plugin.
#[doc(hidden)]
pub const fn check_name(name: &str, contract: &str) {
    let (name, contract) = (name.as_bytes(), contract.as_bytes());
    let mut i = 0;
    while i < contract.len() {
        assert!(i < name.len() && name[i] == contract[i], "the method name must start with the id given to contract!, e.g. \"example.create\"");
        i += 1;
    }
    assert!(i < name.len() && name[i] == b'.', "the method name must start with the id given to contract!, e.g. \"example.create\"");
}

/// Names the contract and lists its methods and synced tables. Use it once, at the top of the crate:
/// `contract!("example", methods = [CreateItem], tables = [ItemRow]);`
///
/// It creates a type `Contract`. `#[method]` and `#[table]` need it, so other files of the crate start with
/// `use crate::Contract;`.
#[macro_export]
macro_rules! contract {
    ($id:literal $(, methods = [$($method:ty),* $(,)?])? $(, tables = [$($table:ty),* $(,)?])? $(,)?) => {
        /// Stands for this contract, e.g. where a plugin declares what it requires.
        #[derive(Debug)]
        pub struct Contract;
        impl $crate::ContractInfo for Contract {
            const ID: &'static str = $id;
            const VERSION: &'static str = env!("CARGO_PKG_VERSION");
            const METHODS: &'static [$crate::MethodInfo] = &[$($($crate::MethodInfo::of::<$method>()),*)?];
            const TABLES: &'static [fn() -> $crate::TableInfo] = &[$($($crate::synced::<$table>()),*)?];
        }
        $($(impl $crate::Listed for $method {})*)?
        $($(impl $crate::ListedTable for $table {})*)?
    };
}
