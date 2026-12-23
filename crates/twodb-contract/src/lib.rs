#![doc = include_str!("../README.md")]
mod error;
mod id;
mod method;
mod scope;
mod table;

pub use error::{CallError, ContractError, Error, Result};
pub use id::{Id, InvalidId};
pub use method::{ContractInfo, Listed, Method, MethodInfo, Returns, Spaces};
pub use scope::*;
pub use table::{
    Column, ColumnInfo, ColumnValue, Filter, Json, Key, Kind, ListedTable, Merge, Order, Query, Row, ServerOnly, Synced, TableInfo, Value, Visible,
};
pub use twodb_macros::{contract_error, data, method, table};
#[doc(hidden)]
pub use method::{check_name, listed};
#[doc(hidden)]
pub use table::{listed_table, same_type, synced};
#[doc(hidden)]
pub use {serde, serde_json};

pub mod prelude {
    pub use crate::{Error, Id, Json, Result, Returns, Row, SpaceId, UserId, WorkspaceId, contract, contract_error, data, method, table};
}
