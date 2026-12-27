#![doc = include_str!("../README.md")]
extern crate self as twodb_contract; // the macros write `::twodb_contract`

mod describe;
mod error;
mod file;
mod id;
pub mod kernel;
mod method;
mod scope;
mod search;
mod sql;
mod table;
mod work;

pub use describe::{ErrorInfo, MethodSchemas};
pub use error::{CallError, ContractError, Error, Result};
pub use file::{File, FileId, UploadLink};
pub use id::{Id, InvalidId};
pub use method::{ContractInfo, Listed, Method, MethodInfo, Only, Request, Returns, Spaces, StreamMethod, Streams, ToolUse};
pub use scope::*;
pub use sql::{ForeignLimits, ForeignReply, ForeignSql, NamedRows, SqlFunction, good_foreign_name};
pub use search::{SearchColumn, SearchInfo, SearchText, search_words};
pub use table::{
    Column, ColumnInfo, ColumnValue, Filter, Json, Key, Kind, ListedTable, Merge, Order, Query, Row, ServerOnly, Synced, TableInfo, Value, Visible,
};
pub use twodb_macros::{contract_error, data, event, job, method, table};
pub use work::{Event, Job, ListedEvent, ListedJob, Planned};
#[doc(hidden)]
pub use method::{check_name, listed};
#[doc(hidden)]
pub use file::not_uploaded;
#[doc(hidden)]
pub use work::{listed_event, listed_job};
#[doc(hidden)]
pub use sql::{SQLITE_TABLES, runtime_table, sql_words};
#[doc(hidden)]
pub use table::{listed_table, same_type, synced};
#[doc(hidden)]
pub use {schemars, serde, serde_json};

pub mod prelude {
    pub use crate::{Error, FileId, Id, Job, Json, Result, Returns, Row, SpaceId, Streams, UploadLink, UserId, WorkspaceId, contract, contract_error, data, event, job, method, table};
}
