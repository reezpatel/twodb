#![doc = include_str!("../README.md")]
pub mod calendar;
pub mod mail;
#[cfg(feature = "provider")]
pub mod provider;
pub mod rules;

#[cfg(feature = "provider")]
pub use twodb_http::Http;
