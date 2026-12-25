#![doc = include_str!("../README.md")]
mod client;
mod output;
mod run;
mod server;
mod speak;

pub use client::{Holder, Watching};
pub use server::main;
pub use speak::{About, Piece, Problem, Run, Size, Start, State, VERSION};
