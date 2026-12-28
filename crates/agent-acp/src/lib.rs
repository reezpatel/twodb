#![doc = include_str!("../README.md")]
mod about;
mod acp;
mod ask;
mod commands;
mod host;
mod input;
mod line;
mod serve;
mod show;
mod tell;

pub use acp::{Acp, AcpBuilder, Gone};
pub use input::fill;
pub use host::{Command, Host, McpHow, McpServer, ModelChoice, More, Opened, Opening};
