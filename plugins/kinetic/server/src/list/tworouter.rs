use super::*;
use tworouter_api as api;
use twodb_contract::data;

#[data]
struct NeedsSignIn {
    connection: api::ConnectionId,
    name: String,
}
pub fn events() -> Vec<Happening> {
    vec![event("Connection needs a new sign-in", "A provider of models does not accept its key any more", async |_, e: api::SignInNeeded| Ok((NeedsSignIn { connection: e.connection, name: e.name }, None)))]
}
