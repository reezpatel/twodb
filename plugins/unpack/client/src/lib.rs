//! Android-facing local client service.
//!
//! The row boundary is deliberately small: `ScreenQuery` and `ScreenEdit` are validated by
//! `twodb-client`; no SQL is accepted from Kotlin or Dart. Inventory tables are available only
//! after the contract owner supplies `unpack-api` and enables `unpack-contract` in the Android
//! build. Sign-in, workspace, sync and watch operations are real in either configuration.

mod android;
mod checks;
mod native;
mod service;

pub use service::{NativeService, Response};
