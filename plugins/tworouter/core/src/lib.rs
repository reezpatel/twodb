#![doc = include_str!("../README.md")]
pub mod audio;
pub mod auth;
mod catalog;
pub mod chat;
mod error;
pub mod models;
mod openai;
mod provider;
pub mod quota;
pub mod signin;
pub mod wire;

pub use catalog::Settings;
pub use chat::{ChatEvent, ChatRequest, ChatStream, Finish, Usage};
pub use error::{Kind, Result, RouterError};
pub use models::{Model, ModelsDev};
pub use openai::{Fold, Pieces};
pub use provider::{Account, Field, Live, Provider, Registry};
pub use quota::{Quota, Unit};
pub use signin::Tokens;
pub use twodb_http::Http;

/// Milliseconds since 1970.
pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}
/// Letters and digits nobody can guess.
pub(crate) fn random(bytes: usize) -> String {
    use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
    let mut b = vec![0; bytes];
    getrandom::fill(&mut b).expect("the system has random numbers");
    URL_SAFE_NO_PAD.encode(b)
}
