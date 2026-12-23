#![doc = include_str!("../README.md")]
mod images;
mod registry;
mod router;
mod upkeep;
mod work;

/// Stands for a plugin that listens to everything, so tests can see which events there were.
#[doc(hidden)]
pub const RECORDER: &str = "(test)";

pub use registry::{Builder, ContractDescription, StartError};
pub use twodb_sdk::runtime::{FileLimits, Storage};
pub use twodb_workspace::MasterKey;
pub use router::{FileOf, Kernel, OutsideCall, PluginStatus, SignedIn};
