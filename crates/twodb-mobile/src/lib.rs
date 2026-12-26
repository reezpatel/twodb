#![doc = include_str!("../README.md")]
mod app;
mod error;
mod files;
mod follow;
mod phone;
mod runtime;
mod secrets;
mod workspace;

pub use app::{AppParts, Asked, FileFor, OpenedApp};
pub use error::{PhoneError, Result};
pub use files::PhoneFile;
pub use follow::{LiveStream, StateWatch, TableWatch};
pub use phone::{HomeInfo, Phone, PhonePairing, PhoneSettings, RemovedHome, SignedInHomes};
pub use runtime::init_log;
pub use secrets::{PhoneKeys, SecretError, SecretStore};
pub use workspace::PhoneWorkspace;
