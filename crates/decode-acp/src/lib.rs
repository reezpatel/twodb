//! Parts of the program `decode-acp`. Only a library so that tests can reach them.
pub mod files;
pub mod found;
pub mod given;
pub mod hold;
pub mod host;
pub mod inspector;
pub mod instructions;
pub mod mcp;
pub mod model;
mod program;
pub mod running;
pub mod settings;

pub use program::main;
