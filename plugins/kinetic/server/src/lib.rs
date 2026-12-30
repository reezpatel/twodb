#![doc = include_str!("../README.md")]
mod agent;
mod approvals;
mod ask;
mod credentials;
mod engine;
mod list;
mod machines;
mod packages;
mod runs;
mod steps;
mod tables;
mod triggers;
mod upkeep;
mod web;
mod workflows;
mod world;

use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Kinetic, "../plugin.toml");

type Cx = twodb_sdk::prelude::Cx<Kinetic>;
type Tx<'a> = twodb_sdk::prelude::Tx<'a, Kinetic>;

const SECOND: i64 = 1000;
const MINUTE: i64 = 60 * SECOND;
const HOUR: i64 = 60 * MINUTE;
const DAY: i64 = 24 * HOUR;

impl Plugin for Kinetic {
    fn register(r: &mut Registrar<Self>) {
        use tables::*;
        r.migration(FIRST_PROJECTS);
        r.table::<ProjectRow>();
        r.table::<FolderRow>();
        r.table::<WorkflowRow>();
        r.table::<VersionRow>();
        r.table::<TriggerRow>();
        r.table::<RunRow>();
        r.table::<StepRow>();
        r.table::<ValueRow>();
        r.table::<AgentRow>();
        r.table::<ApprovalRow>();
        r.table::<PinRow>();
        r.table::<CredentialRow>();
        r.table::<TemplateRow>();
        workflows::register(r);
        runs::register(r);
        steps::register(r);
        machines::register(r);
        triggers::register(r);
        approvals::register(r);
        credentials::register(r);
        packages::register(r);
        list::register(r);
        upkeep::register(r);
    }
}

/// Everything that changes runs goes through this, so their jobs do not depend on who happened to start them.
fn db(cx: &Cx) -> twodb_sdk::Db<Kinetic> {
    cx.as_server().db()
}
fn error(code: &'static str, message: impl Into<std::borrow::Cow<'static, str>>) -> Error {
    Error::new(code, message)
}
fn missing() -> Error {
    error("kinetic.missing", "This does not exist any more.")
}
/// Milliseconds as a text such as `2026-12-31T18:00:00Z`.
fn iso(at: i64) -> String {
    kinetic_core::times::write_time(at, "%Y-%m-%dT%H:%M:%SZ", "UTC").unwrap_or_default()
}
/// At most so many characters.
fn short(s: &str, most: usize) -> String {
    if s.chars().count() <= most { s.into() } else { s.chars().take(most - 1).chain(['…']).collect() }
}
/// The name of an enum without fields, as it is in JSON.
fn text_of(v: impl serde::Serialize) -> String {
    match serde_json::to_value(v) {
        Ok(serde_json::Value::String(s)) => s,
        _ => String::new(),
    }
}
fn read_text<T: serde::de::DeserializeOwned>(s: &str) -> Result<T> {
    serde_json::from_value(s.into()).map_err(Error::internal)
}
