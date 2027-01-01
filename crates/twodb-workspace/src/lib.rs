#![doc = include_str!("../README.md")]
mod broken;
mod files;
mod foreign;
pub mod jobs;
mod people;
mod push;
mod read;
mod search;
mod secrets;
mod shared;
mod sql;
pub mod sync;
mod tables;
pub mod upkeep;

pub use files::{Workspace, Workspaces};
pub use people::{Info, Member, SpaceInfo};
pub use push::PushAddress;
pub use secrets::{Keys, MasterKey};
pub use tables::{Tables, app_schema, version_number};

/// For the tests of this crate.
#[doc(hidden)]
pub mod testing {
    use crate::Tables;
    use db_sync::Hub;

    pub fn hub(file: &std::path::Path, tables: &Tables) -> Hub {
        Hub::open(rusqlite::Connection::open(file).expect("open"), tables.schema()).expect("open")
    }
}
