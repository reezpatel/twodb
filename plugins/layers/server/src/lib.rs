#![doc = include_str!("../README.md")]
mod agent;
mod boards;
mod chat;
mod changes;
mod comments;
mod diagrams;
mod guests;
mod links;
mod live;
mod look;
mod tables;
mod upkeep;

use layers_api::Contract;
use twodb_sdk::prelude::*;

twodb_sdk::plugin!(Layers, "../plugin.toml");

type Cx = twodb_sdk::prelude::Cx<Layers>;
type Tx<'a> = twodb_sdk::prelude::Tx<'a, Layers>;

impl Plugin for Layers {
    fn register(r: &mut Registrar<Self>) {
        tables::register(r);
        look::register(r);
        boards::register(r);
        diagrams::register(r);
        changes::register(r);
        comments::register(r);
        links::register(r);
        guests::register(r);
        live::register(r);
        upkeep::register(r);
        twodb_agent::register_agents(r);
        chat::register(r);
    }
}

fn not_found() -> Error {
    Error::new("layers.not_found", "This does not exist. Maybe it was deleted.")
}
fn invalid(text: impl Into<String>) -> Error {
    Error::new("layers.value", text.into())
}
fn limit(text: impl Into<String>) -> Error {
    Error::new("layers.limit", text.into())
}
/// One line, cut at both ends.
fn line(what: &str, text: &str, most: usize) -> Result<String> {
    let t: String = text.chars().map(|c| if c.is_control() || matches!(c, '\u{2028}' | '\u{2029}') { ' ' } else { c }).collect();
    let t = t.trim().to_string();
    if t.chars().count() > most { Err(limit(format!("{what} has at most {most} letters."))) } else { Ok(t) }
}
/// Work that takes a while, e.g. drawing.
async fn slow<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T> {
    tokio::task::spawn_blocking(f).await.map_err(|e| Error::internal(format!("drawing crashed: {e}")))
}
