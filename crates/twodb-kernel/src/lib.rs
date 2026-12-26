#![doc = include_str!("../README.md")]
mod images;
pub use twodb_domains as domains;
mod push;
mod registry;
mod router;
mod upkeep;
mod work;

/// Stands for a plugin that listens to everything, so tests can see which events there were.
#[doc(hidden)]
pub const RECORDER: &str = "(test)";

pub use push::Pushed;
pub use registry::{Builder, ContractDescription, StartError};
pub use twodb_sdk::runtime::{FileLimits, Storage};
pub use twodb_workspace::{MasterKey, PushAddress, sync::SyncLimits};
pub use router::{FileOf, Kernel, OutsideCall, PluginStatus, SignedIn};
