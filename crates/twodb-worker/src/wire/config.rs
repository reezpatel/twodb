//! The settings file.
use crate::sessions::{AgentSettings, SavedPrompt, Settings as Sessions};
use serde::Deserialize;
use serde_json::{Map, Value};
use std::{collections::HashMap, fs, io, net::SocketAddr, os::unix::fs::MetadataExt, path::{Path, PathBuf}};

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Config {
    /// Of this machine, for the apps.
    pub name: Option<String>,
    pub listen: Option<SocketAddr>,
    /// Where apps on other machines connect: `auto` (usual), `off`, or an address.
    pub remote: Option<String>,
    /// What they use instead of that address, e.g. if it is inside of a container.
    pub remote_address: Option<String>,
    /// Web pages that may connect.
    pub origins: Vec<String>,
    /// Only folders in here can be used.
    pub root: Option<PathBuf>,
    /// `false` is the same as `--no-commands`.
    pub commands: Option<bool>,
    /// Questions are answered with the first option, as nobody is there.
    pub away: bool,
    /// The program `code-server`, for the editor in the apps.
    pub editor: Option<String>,
    /// Settings of `decode-acp`: address, key, model and so on.
    pub decode: Map<String, Value>,
    pub agents: Vec<Agent>,
    pub prompts: Vec<Prompt>,
    /// More names of the environment that no program gets. `TWODB_..` never gets there.
    pub hide: Vec<String>,
}
/// Another program that speaks ACP.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Agent {
    pub id: String,
    pub name: Option<String>,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    /// It can only have one session, so each gets a process of its own.
    #[serde(default)]
    pub single: bool,
}
/// Offered as `/name`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Prompt {
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub text: String,
}

impl Config {
    /// `must`: it has to be there. The errors never show what is in the file, as there can be keys.
    pub fn read(path: &Path, must: bool) -> Result<Self, String> {
        let shown = path.display();
        let text = match fs::read_to_string(path) {
            Err(e) if e.kind() == io::ErrorKind::NotFound && !must => return Ok(Config::default()),
            t => t.map_err(|e| format!("The settings in {shown} cannot be read: {e}."))?,
        };
        let wrong = |e: serde_json::Error| {
            let why = e.to_string();
            // Such a message quotes the value.
            let why = if why.starts_with("invalid") { "there is a value of a wrong kind" } else { &why };
            format!("The settings in {shown} are wrong at line {}, column {}: {why}.", e.line(), e.column())
        };
        serde_json::from_str(&text).map_err(wrong)
    }
    pub fn warn_if_others_can_read(path: &Path) {
        if fs::metadata(path).is_ok_and(|m| m.mode() & 0o077 != 0) {
            tracing::warn!("Others can read the settings in {}. If there is a key in it, change that with `chmod 600`.", path.display());
        }
    }
    /// The part that can change while the worker runs.
    pub fn sessions(&self, commands: bool) -> Sessions {
        let agents = self.agents.iter().cloned().map(|a| AgentSettings {
            name: a.name.unwrap_or_else(|| a.id.clone()), id: a.id, command: a.command, args: a.args, env: a.env, single: a.single,
        });
        let prompts = self.prompts.iter().cloned().map(|p| SavedPrompt { name: p.name, description: p.description, text: p.text });
        Sessions { agents: agents.collect(), prompts: prompts.collect(), decode: self.decode.clone(), commands, away: self.away, hide: self.hide.clone() }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_what_is_wrong_but_not_what_is_in_it() {
        let d = tempfile::tempdir().unwrap();
        let path = d.path().join("settings.json");
        assert_eq!(Config::read(&path, false).unwrap(), Config::default());
        assert!(Config::read(&path, true).unwrap_err().contains("cannot be read"));
        let read = |text: &str| {
            fs::write(&path, text).unwrap();
            Config::read(&path, true)
        };
        let c = read(r#"{ "listen": "127.0.0.1:1", "decode": { "key": "sk-1" }, "agents": [{ "id": "x", "command": "y" }], "prompts": [{ "name": "a", "text": "b" }] }"#).unwrap();
        let s = c.sessions(false);
        assert!(!s.commands && s.agents[0].name == "x" && s.prompts[0].text == "b" && s.decode["key"] == "sk-1");
        assert!(read(r#"{ "listn": 1 }"#).unwrap_err().contains("listn"));
        for text in [r#"{ "decode": "sk-secret" }"#, r#"{ "commands": "sk-secret" }"#, r#"{ "listen": "sk-secret" }"#, r#"{ "decode": { "key": "sk-secret" "#] {
            let e = read(text).unwrap_err();
            assert!(!e.contains("sk-secret") && e.contains("line 1"), "{e}");
        }
    }
}
