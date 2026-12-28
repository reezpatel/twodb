//! What all machines have in common, as this worker uses it.
use super::counts::{McpServer, Skill};
use crate::sessions::SavedPrompt;
use decode_api::*;
use serde_json::{Map, Value, json};
use std::{collections::BTreeMap, path::PathBuf};
use twodb_client::{Workspace, contract::{Id, Result, Row, SpaceId}};

pub type SkillFiles = Vec<SkillFileRow>;

#[derive(Clone, Default, PartialEq)]
pub struct Shared {
    /// For every session.
    pub instructions: String,
    pub prompts: Vec<SavedPrompt>,
    /// All of them. Which ones count for a session: `Shared::given`.
    pub skills: Vec<Skill>,
    /// With their secrets: never log it. Only those that this machine can use.
    pub servers: Vec<McpServer>,
    pub subagents: Vec<SubagentRow>,
    /// Where all skills are.
    pub copies: Option<PathBuf>,
    /// Of each space, a folder with skills for other agents than ours. Only if there are any.
    pub others: BTreeMap<SpaceId, PathBuf>,
    /// This one, in the list of workers.
    pub worker: Option<Id<WorkerRow>>,
    pub away: bool,
    pub models: Option<Models>,
    pub folders: Vec<HubFolder>,
    /// Folders that somebody took from the list, or whose space was deleted. See `Hub::forget_folders`.
    pub removed: Vec<String>,
    /// For the user, on the page of this worker.
    pub problems: Vec<String>,
}
/// TwoRouter on the server.
#[derive(Clone, PartialEq)]
pub struct Models {
    pub address: String,
    pub key: String,
}
#[derive(Debug, Clone, PartialEq)]
pub struct HubFolder {
    pub path: String,
    /// Also decides whose memory it uses.
    pub name: String,
    pub space: Option<SpaceId>,
}

pub struct Rows {
    pub instructions: String,
    pub prompts: Vec<PromptRow>,
    pub skills: Vec<(SkillRow, SkillFiles)>,
    pub subagents: Vec<SubagentRow>,
    pub servers: Vec<McpServerRow>,
    pub away: bool,
    pub folders: Vec<HubFolder>,
    pub spaces: Vec<SpaceId>,
}
pub fn read(w: &Workspace, worker: Id<WorkerRow>) -> Result<Rows> {
    w.read(|r| {
        let r = r.in_spaces(&[]);
        let mut skills = vec![];
        for s in r.all(SkillRow::query().filter(SkillRow::ENABLED.eq(true)).order(SkillRow::NAME.asc()))? {
            let files = r.all(SkillFileRow::query().filter(SkillFileRow::SKILL_ID.eq(s.id)))?;
            skills.push((s, files));
        }
        let mut folders = vec![];
        for f in r.all(FolderRow::query().filter(FolderRow::WORKER_ID.eq(worker)))? {
            folders.push(HubFolder { space: r.spaces_of::<FolderRow>(&f.id)?.first().copied(), path: f.path, name: f.name });
        }
        Ok(Rows {
            instructions: r.get(&InstructionRow::the_id())?.map(|i: InstructionRow| i.text).unwrap_or_default(),
            prompts: r.all(PromptRow::query().order(PromptRow::NAME.asc()))?,
            skills,
            subagents: r.all(SubagentRow::query().filter(SubagentRow::ENABLED.eq(true)).order(SubagentRow::NAME.asc()))?,
            servers: r.all(McpServerRow::query().filter(McpServerRow::ENABLED.eq(true)).order(McpServerRow::NAME.asc()))?,
            away: r.get(&PreferenceRow::id_of(r.user()))?.is_some_and(|p: PreferenceRow| p.away),
            folders,
            spaces: r.spaces()?.into_iter().map(|s| s.0).collect(),
        })
    })
}

/// As in `.mcp.json`.
pub fn server(s: &McpServerRow, secrets: &BTreeMap<String, String>) -> Result<Value, String> {
    let fill = |t: &String| fill(t, secrets);
    let pairs = |all: &BTreeMap<String, String>| all.iter().map(|(k, v)| Ok((k.clone(), json!(fill(v)?)))).collect::<Result<Map<_, _>, String>>();
    if let Some(a) = &s.address {
        return Ok(json!({ "type": "http", "url": fill(a)?, "headers": pairs(&s.headers.0)? }));
    }
    let args = s.arguments.0.iter().map(fill).collect::<Result<Vec<_>, _>>()?;
    Ok(json!({ "command": s.command, "args": args, "env": pairs(&s.variables.0)? }))
}
/// `${NAME}` becomes the secret. A variable of this machine works too, and is left for whoever starts the server.
fn fill(text: &str, secrets: &BTreeMap<String, String>) -> Result<String, String> {
    let mut out = String::new();
    let mut rest = text;
    while let Some((before, after)) = rest.split_once("${") {
        out.push_str(before);
        match after.split_once('}').and_then(|(name, end)| Some((secrets.get(name)?, end))) {
            Some((v, end)) => {
                // It would be filled in once more.
                if v.contains("${") {
                    return Err("one of its secrets contains `${`, which is not possible".into());
                }
                out.push_str(v);
                rest = end;
            }
            None => {
                out.push_str("${");
                rest = after;
            }
        }
    }
    Ok(out + rest)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secrets_are_filled_in() {
        let s: BTreeMap<_, _> = [("A", "1"), ("B", "x${A}")].map(|(k, v)| (k.to_string(), v.to_string())).into();
        assert_eq!(fill("--t=${A}${A} ${HOME} ${ $A }", &s).unwrap(), "--t=11 ${HOME} ${ $A }");
        assert_eq!(fill("${A", &s).unwrap(), "${A");
        assert!(!fill("${B}", &s).unwrap_err().contains('x'));
    }
}
