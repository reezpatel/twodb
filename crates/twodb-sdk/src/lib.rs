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
mod agent;
mod bucket;
pub mod capability;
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
#[doc(hidden)]
pub mod runtime;
mod sql;
mod stream;
mod ticket;
mod work;

pub use crate::http::{Body, BrowserCredential, HttpReply, HttpRequest};
pub use agent::AsAgent;
pub use bucket::Bucket;
pub use cx::Cx;
pub use db::{Change, Db, Member, Tx};
pub use files::{Files, ImageSize};
pub use kv::{EncryptedKv, Kv, Secret, ServerEncryptedKv, ServerKv, TxEncryptedKv, TxKv};
pub use live::{Heard, Listener};
pub use plugin::*;
pub use push::Push;
pub use registrar::{Registrar, Search};
pub use sql::{Col, FoundColumn, NewTable, Reading, Runtime};
pub use stream::{Out, Pieces};
pub use ticket::{TicketClaims, issue as issue_ticket, verify as verify_ticket};
#[doc(hidden)]
pub use tracing;
pub use twodb_contract::*;
pub use twodb_http::{Connector, Http};
pub use twodb_macros::plugin;
#[doc(hidden)]
pub use {::http as http_types, bytes};

pub mod prelude {
    pub use crate::runtime::Origin;
    pub use crate::{
        CallError, Change, Cx, Error, FileId, Heard, Id, ImageSize, Job, Json, Out, Plugin, Principal, Push, Registrar, Result, Row,
        Secret, SpaceId, Tx, UploadLink, UserId, WorkspaceId, table,
    };
    pub use std::time::Duration;
    pub use tracing::{debug, error, info, warn};
}
