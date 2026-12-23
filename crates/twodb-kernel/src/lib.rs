#![doc = include_str!("../README.md")]
mod registry;
mod router;

pub use registry::{Builder, StartError};
pub use twodb_workspace::MasterKey;
pub use router::{Kernel, OutsideCall, SignedIn};
