#![doc = include_str!("../README.md")]
mod scope;
pub use scope::*;

use decode_api::*;
use std::collections::BTreeMap;
use twodb_contract::prelude::*;

pub const LONGEST_TITLE: usize = 120;
pub const LONGEST_MEMORY: usize = 20_000;
/// Instructions, prompts, a skill or a sub-agent, in bytes.
pub const LONGEST_TEXT: usize = 200_000;
/// A file of a skill as it is stored, so with base64.
pub const LARGEST_FILE: usize = 700_000;

pub fn invalid(message: impl Into<String>) -> Error {
    Error::new("decode.invalid", message.into())
}
/// Whose memory a project has. The same name on two machines is the same project.
pub fn folder_principal(name: &str) -> String {
    format!("folder/{name}")
}
/// Capitals make no difference.
pub fn same_name(a: &str, b: &str) -> bool {
    a.to_lowercase() == b.to_lowercase()
}

/// Whether a row can be saved like this.
pub trait Check {
    fn check(&self) -> Result<()>;
}
impl Check for InstructionRow {
    fn check(&self) -> Result<()> {
        if self.id != InstructionRow::the_id() {
            return Err(invalid("There is only one text with instructions."));
        }
        long(&self.text, "The text")
    }
}
impl Check for PromptRow {
    fn check(&self) -> Result<()> {
        short_name(&self.name)?;
        line(&self.description, "The description", 1000)?;
        filled(&self.text, "The text")?;
        long(&self.text, "The text")
    }
}
impl Check for SkillRow {
    fn check(&self) -> Result<()> {
        short_name(&self.name)?;
        filled(&self.description, "The description")?;
        line(&self.description, "The description", 2000)?;
        scopes(&self.scopes.0)?;
        if self.for_others && self.scopes.0.iter().flatten().any(|s| !matches!(s, Scope::Space { .. })) {
            return Err(invalid("Other agents can only get a skill that is for all or for spaces."));
        }
        long(&self.text, "The text")
    }
}
impl Check for SkillFileRow {
    fn check(&self) -> Result<()> {
        // It becomes a file on every machine, so it must stay in its folder.
        let parts: Vec<&str> = self.path.split('/').collect();
        let fine = |p: &&str| !p.is_empty() && *p != "." && *p != ".." && !p.contains(|c: char| c.is_control() || "\\:*?\"<>|".contains(c));
        if self.path.len() > 300 || parts.len() > 10 || !parts.iter().all(fine) {
            return Err(invalid("The path of a file looks like scripts/check.py."));
        }
        if self.path.eq_ignore_ascii_case("SKILL.md") {
            return Err(invalid("SKILL.md is the text of the skill itself."));
        }
        if self.data.len() > LARGEST_FILE {
            return Err(invalid("The file is too large. 500 KB are possible."));
        }
        let base64 = |b: u8| b.is_ascii_alphanumeric() || b"+/=".contains(&b);
        if self.base64 && !(self.data.len().is_multiple_of(4) && self.data.bytes().all(base64)) {
            return Err(invalid("The file is not in base64."));
        }
        Ok(())
    }
}
impl Check for McpServerRow {
    fn check(&self) -> Result<()> {
        short_name(&self.name)?;
        match (&self.command, &self.address) {
            (Some(c), None) => {
                filled(c, "The command")?;
                line(c, "The command", 2000)?;
            }
            (None, Some(a)) => web_address(a)?,
            _ => return Err(invalid("A server needs either a command or an address.")),
        }
        if self.arguments.0.len() > 100 || self.arguments.0.iter().any(|a| a.len() > 5000 || a.contains('\0')) {
            return Err(invalid("The arguments are too long."));
        }
        for name in self.variables.0.keys().chain(&self.secrets.0) {
            variable(name)?;
        }
        let header = |n: &String| (1..=100).contains(&n.len()) && n.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b));
        if !self.headers.0.keys().all(header) {
            return Err(invalid("The name of a header has only letters, digits, - and _."));
        }
        scopes(&self.scopes.0)?;
        values(&self.variables.0)?;
        values(&self.headers.0)
    }
}
impl Check for SubagentRow {
    fn check(&self) -> Result<()> {
        short_name(&self.name)?;
        filled(&self.description, "The description")?;
        line(&self.description, "The description", 2000)?;
        filled(&self.instructions, "The instructions")?;
        long(&self.instructions, "The instructions")?;
        if let Some(m) = &self.model {
            filled(m, "The model")?;
            line(m, "The model", 200)?;
        }
        if self.tools.0.iter().flatten().any(|t| t.is_empty() || t.len() > 200) || self.tools.0.iter().flatten().count() > 200 {
            return Err(invalid("The list of tools is wrong."));
        }
        if self.scopes.0.iter().flatten().any(|s| matches!(s, Scope::Subagent { .. })) {
            return Err(invalid("A sub-agent cannot be only for another sub-agent."));
        }
        if self.skills.0.iter().flatten().count() > 200 || self.mcp_servers.0.iter().flatten().count() > 200 {
            return Err(invalid("At most 200 skills and 200 servers can be chosen."));
        }
        scopes(&self.scopes.0)
    }
}
impl Check for AgentRow {
    fn check(&self) -> Result<()> {
        if !agent_name(&self.name) || self.id != AgentRow::id_of(&self.name) {
            return Err(invalid("The name of an agent looks like kinetic/1234."));
        }
        filled(&self.title, "The title")?;
        line(&self.title, "The title", 200)
    }
}
impl Check for MemoryRow {
    fn check(&self) -> Result<()> {
        principal(&self.principal)?;
        memory(&self.title, &self.text)?;
        if self.id != MemoryRow::id_of(&self.principal, &self.title) { Err(invalid("The id of a memory comes from its title.")) } else { Ok(()) }
    }
}
impl Check for SessionMemoryRow {
    fn check(&self) -> Result<()> {
        filled(&self.session, "The session")?;
        line(&self.session, "The session", 200)?;
        memory(&self.title, &self.text)?;
        if self.id != SessionMemoryRow::id_of(self.user_id, &self.session, &self.title) { Err(invalid("The id of a memory comes from its title.")) } else { Ok(()) }
    }
}
impl Check for FolderRow {
    fn check(&self) -> Result<()> {
        folder_name(&self.name)?;
        if let Some(t) = &self.title {
            filled(t, "The display name")?;
            line(t, "The display name", 100)?;
        }
        if !self.path.starts_with('/') || self.path.len() > 4096 || self.path.contains('\0') {
            return Err(invalid("The path of a folder is a full one."));
        }
        if self.id != FolderRow::id_of(self.worker_id, &self.path) { Err(invalid("The id of a folder comes from its path.")) } else { Ok(()) }
    }
}
impl Check for WorkerRow {
    fn check(&self) -> Result<()> {
        filled(&self.name, "The name")?;
        line(&self.name, "The name", 100)?;
        if ![&self.system, &self.version].iter().all(|t| (1..=50).contains(&t.len()) && !t.contains(|c: char| c.is_control())) {
            return Err(invalid("The system or the version is wrong."));
        }
        if self.address.as_deref().is_some_and(|a| !is_host_and_port(a)) {
            return Err(invalid("The address of a worker looks like 100.69.1.2:4700."));
        }
        if self.fingerprint.as_deref().is_some_and(|f| f.len() != 64 || !f.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))) {
            return Err(invalid("The fingerprint is wrong."));
        }
        // Nothing would protect the connection.
        if self.address.is_some() && self.fingerprint.is_none() { Err(invalid("A worker with an address needs a certificate.")) } else { Ok(()) }
    }
}

/// `name` of a prompt, skill, server or sub-agent.
pub fn short_name(name: &str) -> Result<()> {
    let fine = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit() || b"-_".contains(&b);
    if (1..=60).contains(&name.len()) && name.bytes().all(fine) && name.as_bytes()[0].is_ascii_alphanumeric() {
        Ok(())
    } else {
        Err(invalid("A name has only small letters, digits, - and _, and at most 60 of them."))
    }
}
pub fn folder_name(name: &str) -> Result<()> {
    filled(name, "The name")?;
    line(name, "The name", 100)?;
    if name.trim() == name { Ok(()) } else { Err(invalid("The name begins or ends with a space.")) }
}
/// Empty for everybody, otherwise `folder/..` or `agent/..`.
pub fn principal(p: &str) -> Result<()> {
    match p.split_once('/') {
        None if p.is_empty() => Ok(()),
        Some(("folder" | "agent", name)) => folder_name(name),
        _ => Err(invalid("Whose memory it is looks like folder/twodb or agent/ask-fincal.")),
    }
}
pub fn memory(title: &str, text: &str) -> Result<()> {
    filled(title, "The title")?;
    line(title, "The title", LONGEST_TITLE)?;
    if title.trim() != title {
        return Err(invalid("The title begins or ends with a space."));
    }
    if text.chars().count() > LONGEST_MEMORY { Err(invalid(format!("The text is too long. {LONGEST_MEMORY} characters are possible."))) } else { Ok(()) }
}
/// Also of a secret, as it becomes a variable of the program.
pub fn variable(name: &str) -> Result<()> {
    let fine = (1..=100).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') && !name.as_bytes()[0].is_ascii_digit();
    if fine { Ok(()) } else { Err(invalid("The name of a variable looks like API_KEY.")) }
}

fn agent_name(name: &str) -> bool {
    name.split_once('/').is_some_and(|(plugin, id)| !plugin.is_empty() && !id.is_empty()) && name.len() <= 200 && !name.contains(|c: char| c.is_control())
}
fn scopes(all: &Option<Vec<Scope>>) -> Result<()> {
    let Some(all) = all else { return Ok(()) };
    if all.is_empty() {
        return Err(invalid("Choose for whom it is."));
    }
    let agent = |s: &Scope| match s {
        Scope::Agent { name } => agent_name(name),
        _ => true,
    };
    let twice = all.iter().enumerate().any(|(i, s)| all[..i].contains(s));
    if all.len() > 200 || twice || !all.iter().all(agent) { Err(invalid("The list of those it is for is wrong.")) } else { Ok(()) }
}
/// `${NAME}` becomes the secret. Otherwise the name of what is missing.
pub fn fill(text: &str, secrets: &BTreeMap<String, String>) -> std::result::Result<String, String> {
    let (mut out, mut rest) = (String::new(), text);
    while let Some((before, after)) = rest.split_once("${") {
        let (name, end) = after.split_once('}').ok_or("in ${..}")?;
        out += before;
        out += secrets.get(name).ok_or(name)?;
        rest = end;
    }
    Ok(out + rest)
}

fn filled(text: &str, what: &str) -> Result<()> {
    if text.trim().is_empty() { Err(invalid(format!("{what} is missing."))) } else { Ok(()) }
}
fn line(text: &str, what: &str, most: usize) -> Result<()> {
    if text.chars().count() > most || text.contains(|c: char| c.is_control()) {
        return Err(invalid(format!("{what} is too long, or has more than one line.")));
    }
    Ok(())
}
fn long(text: &str, what: &str) -> Result<()> {
    if text.len() > LONGEST_TEXT { Err(invalid(format!("{what} is too long."))) } else { Ok(()) }
}
fn values(all: &BTreeMap<String, String>) -> Result<()> {
    if all.len() > 100 || all.values().any(|v| v.len() > 5000 || v.contains(|c: char| c.is_control())) { Err(invalid("The values are too long, or have more than one line.")) } else { Ok(()) }
}
fn web_address(text: &str) -> Result<()> {
    let rest = text.strip_prefix("https://").or(text.strip_prefix("http://"));
    let fine = rest.is_some_and(|r| !r.is_empty() && !r.starts_with('/')) && text.len() <= 2000 && !text.contains(|c: char| c.is_whitespace() || c.is_control());
    if fine { Ok(()) } else { Err(invalid("An address begins with https:// or http://.")) }
}
fn is_host_and_port(text: &str) -> bool {
    let Some((host, port)) = text.rsplit_once(':') else { return false };
    let host = host.strip_prefix('[').and_then(|h| h.strip_suffix(']')).map_or_else(|| (!host.contains(':')).then_some(host), Some);
    port.parse::<u16>().is_ok_and(|p| p > 0) && host.is_some_and(|h| (1..=253).contains(&h.len()) && h.bytes().all(|b| b.is_ascii_alphanumeric() || b".-:".contains(&b)))
}
