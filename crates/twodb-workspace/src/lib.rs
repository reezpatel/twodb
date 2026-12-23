#![doc = include_str!("../README.md")]
mod files;
mod people;
mod tables;

pub use files::{Workspace, Workspaces};
pub use people::{Info, Member, SpaceInfo};

/// For the tests of this crate.
#[doc(hidden)]
pub mod testing {
    use db_sync::{Hub, Schema};

    pub fn hub(file: &std::path::Path, plugins: Schema) -> Hub {
        Hub::open(rusqlite::Connection::open(file).expect("open"), crate::tables::with_own(plugins)).expect("open")
    }
}
