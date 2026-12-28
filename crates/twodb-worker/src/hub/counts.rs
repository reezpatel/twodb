//! What counts for the sessions of a folder: skills, MCP servers and sub-agents that are for all, for its space or for the folder itself.
use super::Shared;
use decode_api::*;
use decode_core::{Scoped, Who};
use serde_json::{Map, Value, json};
use std::path::PathBuf;
use twodb_client::contract::Id;

/// A skill, and where its files are.
#[derive(Debug, Clone, PartialEq)]
pub struct Skill {
    pub id: Id<SkillRow>,
    pub name: String,
    pub scopes: Option<Vec<Scope>>,
    pub for_others: bool,
    pub folder: PathBuf,
    /// Another one if anything in it changes.
    pub mark: String,
}
/// Without `Debug`, as there are secrets in it.
#[derive(Clone, PartialEq)]
pub struct McpServer {
    pub id: Id<McpServerRow>,
    pub name: String,
    pub scopes: Option<Vec<Scope>>,
    /// As in `.mcp.json`.
    pub how: Value,
}
macro_rules! scoped {
    ($($t:ty)*) => {$(
        impl Scoped for $t {
            fn name(&self) -> &str {
                &self.name
            }
            fn scopes(&self) -> Option<&[Scope]> {
                self.scopes.as_deref()
            }
        }
    )*};
}
scoped! { Skill McpServer }

fn is_for(x: &impl Scoped, s: &Scope) -> bool {
    x.scopes().is_some_and(|all| all.contains(s))
}
/// Those that a sub-agent has instead, if some were chosen. One that is for others is not used.
fn chosen<'a, R: Scoped + 'a, I: PartialEq>(who: &Who, all: &'a [R], ids: &Option<Vec<Id<I>>>, id: impl Fn(&R) -> &Id<I>, left: &mut Vec<&'a str>) -> Option<Vec<&'a R>> {
    let mine: Vec<&R> = all.iter().filter(|x| ids.as_ref().is_some_and(|ids| ids.iter().any(|i| i == id(x)))).collect();
    left.extend(mine.iter().filter(|x| !who.has(**x)).map(|x| x.name()));
    ids.as_ref().map(|_| who.pick(mine))
}
fn folders(all: Vec<&Skill>) -> Vec<&PathBuf> {
    all.into_iter().map(|s| &s.folder).collect()
}
fn hows(all: Vec<&McpServer>) -> Map<String, Value> {
    all.into_iter().map(|s| (s.name.clone(), s.how.clone())).collect()
}

impl Shared {
    fn who(&self, folder: &str) -> Who {
        let local = self.worker.map(|w| Scope::Folder { id: FolderRow::id_of(w, folder) });
        Who { local, space: self.folders.iter().find(|f| f.path == folder).and_then(|f| f.space) }
    }
    /// Name and how, as in `.mcp.json`.
    pub fn servers(&self, folder: &str) -> Map<String, Value> {
        hows(self.who(folder).pick(&self.servers))
    }
    /// As `decode-acp` takes it with a session.
    pub fn given(&self, folder: &str) -> Value {
        let who = self.who(folder);
        let skills = who.pick(&self.skills);
        let mut marks: Vec<&str> = skills.iter().map(|s| &*s.mark).collect();
        let mut notes = vec![];
        let mut agents = vec![];
        for a in who.pick(&self.subagents) {
            let me = Scope::Subagent { id: a.id };
            let mine = Who { local: Some(me.clone()), space: None };
            let mut left = vec![];
            let instead = chosen(&who, &self.skills, &a.skills.0, |s| &s.id, &mut left);
            let servers = chosen(&who, &self.servers, &a.mcp_servers.0, |s| &s.id, &mut left);
            if !left.is_empty() {
                notes.push(format!("The sub-agent `{}` works without {}, as it is for other spaces, folders or agents.", a.name, left.join(", ")));
            }
            let own = mine.pick(self.skills.iter().filter(|s| is_for(*s, &me)));
            marks.extend(instead.iter().flatten().chain(&own).map(|s| &*s.mark));
            agents.push(json!({
                "name": a.name, "description": a.description, "instructions": a.instructions, "model": a.model, "tools": a.tools,
                "skills": instead.map(folders), "own_skills": folders(own),
                "mcp_servers": servers.map(hows), "own_mcp_servers": hows(mine.pick(self.servers.iter().filter(|s| is_for(*s, &me)))),
            }));
        }
        json!({ "mark": marks.concat(), "skills": folders(skills), "hidden": self.copies, "mcp_servers": self.servers(folder), "agents": agents, "notes": notes })
    }
    /// A folder with the skills of its space for other agents than ours.
    pub fn for_others(&self, folder: &str) -> Option<&PathBuf> {
        self.others.get(&self.who(folder).space?)
    }
}

/// Whether this machine has any use for it, so that it does not ask for the secrets of all others.
pub fn used_here(s: &McpServerRow, worker: Id<WorkerRow>, folders: &[super::HubFolder], subagents: &[SubagentRow]) -> bool {
    let here = |x: &dyn Fn(&Who) -> bool| folders.iter().any(|f| x(&Who { local: Some(Scope::Folder { id: FolderRow::id_of(worker, &f.path) }), space: f.space }));
    s.scopes.0.is_none() || here(&|w| w.has(s)) || subagents.iter().any(|a| is_for(s, &Scope::Subagent { id: a.id }) && (a.scopes.0.is_none() || here(&|w| w.has(a))))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hub::HubFolder;
    use twodb_client::contract::{Json, SpaceId, UserId};

    fn skill(name: &str, scopes: Option<Vec<Scope>>) -> Skill {
        let id = Id::new();
        Skill { id, name: name.into(), scopes, for_others: false, folder: format!("/s/{id}/{name}").into(), mark: format!("<{name}>") }
    }
    fn server(name: &str, scopes: Option<Vec<Scope>>) -> McpServer {
        McpServer { id: Id::new(), name: name.into(), scopes, how: json!({ "url": format!("https://{name}") }) }
    }
    fn agent(name: &str) -> SubagentRow {
        SubagentRow {
            id: Id::new(), name: name.into(), description: "d".into(), instructions: "i".into(), model: None, tools: Json(None), enabled: true, edited_by: UserId::new(), edited_at: 0,
            scopes: Json(None), skills: Json(None), mcp_servers: Json(None),
        }
    }

    #[test]
    fn a_folder_gets_what_is_for_it() {
        let (w, work, home) = (Id::new(), SpaceId::new(), SpaceId::new());
        let folder = |path: &str, space| HubFolder { path: path.into(), name: "x".into(), space: Some(space) };
        let (in_work, in_home, in_a) = (Some(vec![Scope::Space { id: work }]), Some(vec![Scope::Space { id: home }]), Some(vec![Scope::Folder { id: FolderRow::id_of(w, "/a") }]));
        let (mut tester, mut only_home) = (agent("tester"), agent("tester"));
        only_home.scopes = Json(in_home.clone());
        let own = Some(vec![Scope::Subagent { id: tester.id }]);
        let skills = vec![skill("deploy", None), skill("deploy", in_work.clone()), skill("house", in_home.clone()), skill("local", in_a.clone()), skill("secret", own.clone())];
        let servers = vec![server("all", None), server("office", in_work.clone()), server("tests", own)];
        tester.skills = Json(Some(vec![skills[0].id, skills[2].id]));
        let s = Shared { worker: Some(w), folders: vec![folder("/a", work), folder("/b", home)], skills, servers, subagents: vec![tester, only_home], ..Shared::default() };
        let names = |v: &Value| v.as_array().unwrap().iter().map(|p| p.as_str().unwrap().rsplit('/').next().unwrap().to_string()).collect::<Vec<_>>().join(" ");
        let keys = |v: &Value| v.as_object().unwrap().keys().cloned().collect::<Vec<_>>().join(" ");

        let a = s.given("/a");
        assert_eq!((names(&a["skills"]), a["skills"][0] == json!(s.skills[1].folder), keys(&a["mcp_servers"])), ("deploy local".into(), true, "all office".into()));
        let t = &a["agents"][0];
        assert_eq!((names(&t["skills"]), names(&t["own_skills"]), &t["mcp_servers"], keys(&t["own_mcp_servers"])), ("deploy".into(), "secret".into(), &Value::Null, "tests".into()));
        assert!(a["notes"][0].as_str().unwrap().contains("without house,"), "{}", a["notes"]);
        assert_eq!(a["mark"], "<deploy><local><deploy><secret>");
        // The nearer sub-agent with this name is another one, and nothing is chosen for it.
        let b = s.given("/b");
        assert_eq!((names(&b["skills"]), keys(&b["mcp_servers"]), &b["agents"][0]["skills"], b["notes"].as_array().unwrap().len()), ("deploy house".into(), "all".into(), &Value::Null, 0));
        // Not in the list, and below one that is.
        assert_eq!(names(&s.given("/a/b")["skills"]), "deploy");
        assert_eq!(s.servers("/a").len(), 2);
    }
}
