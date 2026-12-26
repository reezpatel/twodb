#![doc = include_str!("../README.md")]
//!
//! ## The same plugin in one file
//!
//! ```
//! # mod example_api {
//! #     use twodb_contract::prelude::*;
//! #     contract!("example", methods = [CreateItem]);
//! #     #[method("example.create", public)]
//! #     pub struct CreateItem { pub title: String }
//! #     impl Returns for CreateItem { type Output = Item; type Error = ExampleError; }
//! #     #[data]
//! #     pub struct Item { pub id: Id<Item>, pub title: String }
//! #     #[contract_error]
//! #     pub enum ExampleError {
//! #         /// The title is empty.
//! #         TitleEmpty,
//! #     }
//! # }
//! use example_api::*;
//! use twodb_sdk::prelude::*;
//!
//! # twodb_sdk::plugin!(Example, inline = "id = 'example'\nversion = '0.1.0'\nscope.spaces = 'none'");
//! # const _: &str = stringify!(
//! twodb_sdk::plugin!(Example, "../plugin.toml");
//! # );
//!
//! impl Plugin for Example {
//!     fn register(r: &mut Registrar<Self>) {
//!         r.method(create);
//!     }
//! }
//!
//! async fn create(cx: Cx<Example>, req: CreateItem) -> Result<Item, ExampleError> {
//!     if req.title.is_empty() {
//!         return Err(ExampleError::TitleEmpty);
//!     }
//!     info!(user = %cx.user()?, "new item");
//!     Ok(Item { id: Id::new(), title: req.title })
//! }
//! ```
pub mod capability;
mod bucket;
mod cx;
#[doc(hidden)]
pub mod db;
mod files;
mod http;
mod kv;
#[doc(hidden)]
pub mod live;
mod plugin;
mod push;
mod registrar;
mod sql;
mod stream;
#[doc(hidden)]
pub mod runtime;
mod work;

pub use bucket::Bucket;
pub use cx::Cx;
pub use db::{Change, Db, Member, Tx};
pub use files::{Files, ImageSize};
pub use crate::http::{Body, HttpReply, HttpRequest};
pub use twodb_http::{Connector, Http};
#[doc(hidden)]
pub use {bytes, ::http as http_types};
pub use live::{Heard, Listener};
pub use kv::{EncryptedKv, Kv, Secret, ServerEncryptedKv, ServerKv, TxEncryptedKv, TxKv};
pub use plugin::*;
pub use push::Push;
pub use registrar::{Registrar, Search};
pub use sql::{Col, FoundColumn, NewTable, Reading, Runtime};
pub use stream::{Out, Pieces};
pub use twodb_contract::*;
pub use twodb_macros::plugin;
#[doc(hidden)]
pub use tracing;

pub mod prelude {
    pub use crate::{CallError, Change, Cx, Error, FileId, Heard, Id, ImageSize, Job, Json, Out, Plugin, Principal, Push, Registrar, Result, Row, Secret, SpaceId, Tx, UploadLink, UserId, WorkspaceId, table};
    pub use std::time::Duration;
    pub use tracing::{debug, error, info, warn};
}
