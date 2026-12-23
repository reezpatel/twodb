#![doc = include_str!("../README.md")]
mod error;
mod id;
mod method;
mod scope;

pub use error::{CallError, ContractError, Error, Result};
pub use id::{Id, InvalidId};
pub use method::{ContractInfo, Listed, Method, MethodInfo, Returns, Spaces};
pub use scope::*;
pub use twodb_macros::{contract_error, data, method};
#[doc(hidden)]
pub use method::{check_name, listed};
#[doc(hidden)]
pub use {serde, serde_json};

pub mod prelude {
    pub use crate::{Error, Id, Result, Returns, SpaceId, UserId, WorkspaceId, contract, contract_error, data, method};
}
