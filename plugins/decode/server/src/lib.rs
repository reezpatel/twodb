#![doc = include_str!("../README.md")]
mod memory;
mod own;
mod rules;
mod shared;
mod tables;
mod workers;

use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Decode, "../plugin.toml");

type Cx = twodb_sdk::prelude::Cx<Decode>;
type Tx<'a> = twodb_sdk::prelude::Tx<'a, Decode>;

impl Plugin for Decode {
    fn register(r: &mut Registrar<Self>) {
        r.table::<tables::TicketRow>();
        r.table::<tables::RemovedRow>();
        r.table::<tables::OwnRow>();
        r.table::<tables::NotUsedRow>();
        rules::register(r);
        shared::register(r);
        own::register(r);
        memory::register(r);
        workers::register(r);
    }
}

fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}
fn error(code: &'static str, message: &'static str) -> Error {
    Error::new(code, message)
}
fn missing() -> Error {
    error("not_found", "This does not exist any more.")
}
/// The key the call came with, if it is that of a program.
fn key(by: &Principal) -> Option<String> {
    match by {
        Principal::ApiKey { key, .. } => Some(key.to_string()),
        _ => None,
    }
}
