//! What only one user has for an agent of a plugin that is theirs alone, such as Nora in Membrain. Other members, workers and agents never get it.
use crate::*;
use std::collections::BTreeMap;
use twodb_contract::prelude::*;

/// Only a name for the ids.
#[data]
pub struct Own {}

/// With revision 0, it is new.
#[data]
pub struct OwnSkill {
    pub id: Id<Own>,
    pub revision: i64,
    pub name: String,
    /// When to use it. The agent always sees this.
    pub description: String,
    pub text: String,
    pub files: Vec<OwnFile>,
    pub enabled: bool,
}
#[data]
pub struct OwnFile { /** Like `examples/mail.md` */ pub path: String, pub text: String }
/// Only with an address, as such an agent runs on the server.
#[data]
pub struct OwnServer {
    pub id: Id<Own>,
    pub revision: i64,
    pub name: String,
    pub address: String,
    /// `${NAME}` stands for a secret.
    pub headers: BTreeMap<String, String>,
    /// Names of those that have a value. The server changes this.
    pub secrets: Vec<String>,
    pub enabled: bool,
}
#[data]
pub enum OwnItem { Skill { skill: OwnSkill }, Server { server: OwnServer } }

/// What the user has for one agent, and what of the shared things it gets.
#[method("decode.own.list", public, interactive_only, spaces = "none", tool = false)]
pub struct ListOwn { /** The id of its plugin */ pub agent: String }
impl Returns for ListOwn { type Output = OwnList; type Error = Error; }
#[data]
pub struct OwnList {
    pub skills: Vec<OwnSkill>,
    pub servers: Vec<OwnServer>,
    /// For all, or for a space. It gets those of all spaces.
    pub shared: Vec<SharedItem>,
}
#[data]
pub struct SharedItem {
    pub id: String,
    pub skill: bool,
    pub name: String,
    pub about: String,
    /// Without one, it is for all.
    pub spaces: Vec<SpaceId>,
    /// The user did not switch it off for this agent.
    pub on: bool,
}
/// Fails with `decode.changed` if it was changed elsewhere meanwhile.
#[method("decode.own.save", public, interactive_only, spaces = "none", tool = false)]
pub struct SaveOwn { pub agent: String, pub item: OwnItem }
impl Returns for SaveOwn { type Output = (); type Error = Error; }
/// Nothing happens if it is gone already.
#[method("decode.own.delete", public, interactive_only, spaces = "none", tool = false)]
pub struct DeleteOwn { pub id: Id<Own> }
impl Returns for DeleteOwn { type Output = (); type Error = Error; }
/// Without a value, it is deleted. Nobody can read it again.
#[method("decode.own.set_secret", public, interactive_only, spaces = "none", tool = false)]
pub struct SetOwnSecret { pub server: Id<Own>, pub name: String, pub value: Option<String> }
impl Returns for SetOwnSecret { type Output = (); type Error = Error; }
/// Whether the agent of this user gets something shared.
#[method("decode.own.use_shared", public, interactive_only, spaces = "none", tool = false)]
pub struct UseShared { pub agent: String, /** Of a [`SharedItem`] */ pub id: String, pub on: bool }
impl Returns for UseShared { type Output = (); type Error = Error; }

/// All that counts for the agent of the calling plugin and user: their own, that of all spaces, and that for all. Only for plugins.
#[method("decode.own.for_agent", spaces = "none")]
pub struct ForAgent {}
impl Returns for ForAgent { type Output = AgentHas; type Error = Error; }
#[data]
pub struct AgentHas {
    pub skills: Vec<OwnSkill>,
    pub servers: Vec<ReadyServer>,
    /// Why something is missing.
    pub problems: Vec<String>,
}
/// With its secrets, so it must never be logged or shown.
#[data]
pub struct ReadyServer { pub name: String, pub address: String, pub headers: BTreeMap<String, String>, /** Must not be in any text */ pub secrets: Vec<String> }
/// Takes over skills that a plugin kept itself. Those that are there already stay as they are.
#[method("decode.own.adopt", spaces = "none")]
pub struct AdoptSkills { pub skills: Vec<OwnSkill> }
impl Returns for AdoptSkills { type Output = (); type Error = Error; }
