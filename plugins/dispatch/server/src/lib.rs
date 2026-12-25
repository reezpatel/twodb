#![doc = include_str!("../../README.md")]
mod jobs;
mod live;
mod tables;
mod workers;

use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Dispatch, "../plugin.toml");

type Cx = twodb_sdk::prelude::Cx<Dispatch>;
type Tx<'a> = twodb_sdk::prelude::Tx<'a, Dispatch>;

impl Plugin for Dispatch {
    fn register(r: &mut Registrar<Self>) {
        r.table::<tables::JobRow>();
        r.table::<tables::OutputRow>();
        r.table::<tables::InputRow>();
        jobs::register(r);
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
    error("not_found", "There is no such job.")
}
